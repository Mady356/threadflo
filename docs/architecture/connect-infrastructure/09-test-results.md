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

## Not run

The other research acceptance commands (`test:research:tally-zoho`, meta, oauth, collection, provenance, provider trials, egress, worker, the ci matrix) were not re-run. They were not changed except by the shared migration and the consent calls, which the foundation suite executes on the research path. A full 28-suite matrix was not started.

Backup and restore was not executed. No operational regression suite was started; operational application code was not changed except the optional v2 branch in `crypto.ts`, which defaults to v1.

Live providers, hosted migrations, and merchant data were not used.
