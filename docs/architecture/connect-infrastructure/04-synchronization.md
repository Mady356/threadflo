# 04 — Synchronization

The worker already leases runs, checkpoints pages and retries. `research.enqueue_due_schedules` only inserts `import_runs` rows. It is called at the start of each `research-worker` loop.

## Schedule row

`research.sync_schedules` is unique on `(connection_id, dataset_key, kind)`. Kinds: `backfill`, `incremental`, `poll`, `reconcile`, `manual`. Modes stay `full`, `incremental`, `range`. Cadence is at least 60 seconds. Priority is 10 incremental, 15 manual, 20 reconcile, 30 poll, 40 backfill. Lower runs first.

`scheduleAdmission` refuses paused, not-due, non-consenting, inactive, already-live, over tenant cap, or over provider cap schedules. The database function is the enforcement, not the helper. `enqueue_due_schedules` takes `FOR UPDATE SKIP LOCKED`. The tenant cap defaults to 4 (`connect_tenant_run_cap`). The provider and account cap defaults to 2 (`connect_provider_run_cap`) and records `last_skip = backpressure` without moving `next_run_at`. A live run records `duplicate`. Incremental mode on a dataset whose descriptor says incremental is unsupported pauses with `unsupported_incremental`. Range mode when `history.rangeSupported` is false pauses with `unsupported_range`. A backfill pauses with `backfill_complete` after a completed run whose `params.schedule_id` is that schedule. `tally.bridge` without an unexpired trial approval that has a `device_id` defers 15 minutes with `bridge_unavailable`. That approval is the Bridge presence this database stores. A paired device that is offline is not a separate signal until Bridge reports presence here.

Incremental params store the consent window in `since` and, when the dataset sync token is a JSON string, that cursor in `sync_token`. The collector sends `sync_token` to the provider as the incremental cursor. Consent still checks the date window, not the opaque cursor.

A schedule is a standing order. `requested_by` is the researcher who created it. `capture_trial_intent` accepts a later insert only when `params.schedule_id` matches that row's requester, connection, tenant and dataset. It does not accept an arbitrary worker insert. Connection operations still require a verified researcher ticket. The new branch reads `dataset_id` only for `import_runs`, because `connection_ops` has no such column.

## What polling is not

Providers that lack updated-since, deletion tombstones, full history or snapshots say so on the dataset descriptor. A partial run stays `partially_completed` and does not replace `last_complete_run_id`. Missing rows in that run are not deletions. Deletion events are written only when `source_records.source_state` becomes `deleted` or `cancelled`.

`freshness` is `never` without a complete run, `stale` after two cadences, otherwise `fresh`.

Manual refresh remains `enqueueRun`. Reauthorization is the existing `authorization_required` status; the scheduler will not enqueue an inactive connection. Bridge reads stay on the local connector. The schedule can queue them; the device still has to be paired.

## Webhooks

Not built. `WebhookReceipt` in `lib/research/delivery.ts` is the future shape: verify HMAC, enqueue a run, ignore the body as evidence.
