# Observability and agent foundation

Implemented on `feat/observability-foundation` and hardened on `harden/observability-production`. This is the diagnostic layer. It does not post stock, talk to a model, or change a deployment.

## 1. Architecture

Business writes still commit in their existing Postgres functions. After that commit, or after an already-recorded failure, Threadflo may insert one diagnostic row. The insert is swallowed if it fails.

```text
workflow commit
  -> activity / idempotency / mutation log   (existing, required)
  -> ops_events                              (optional diagnostic)
       -> ops_errors + ops_issue_signals     (failures only)
       -> PostHog capture                    (only when POSTHOG_KEY is set, not awaited)
```

A person sends a report from Need help?. That insert is required for the success message: if it fails, the screen says so. Reports live in `support_issues`, not in the business audit.

## 2. Reused systems

- `requireOperationalActor` for the store and user on every report and client error.
- `operational_idempotency_keys` and `operational_mutation_log` for posted operations.
- `activity_log` and `raw_data_events` for business history.
- Garment lease, heartbeat, and claim token. Diagnostics run around `runOwnedGarment` and do not mark a job failed.
- `instrumentRoute` / `perfSpan` for latency samples.
- Intelligence, vision-usage, and communications audits.

## 3. New pieces

| Piece | Path |
| --- | --- |
| Migration | `supabase/migrations/072_observability_foundation.sql`, then `073_observability_retention.sql` |
| Event catalogue and sanitising | `lib/observability/model.ts` |
| Best-effort writer | `lib/observability/record.ts` |
| Call sites | `lib/observability/hooks.ts` |
| Reports | `lib/observability/issues.ts` |
| Internal review | `lib/observability/review.ts`, `app/internal/ops/page.tsx` |
| Friction summaries | `lib/observability/friction.ts` |
| Optional PostHog body | `lib/observability/posthog.ts` |
| Future agent boundaries | `lib/observability/agents.ts` |
| Help | `components/observability/HelpReport.tsx` |
| Browser errors | `components/observability/OpsClientMonitor.tsx` |

Wired from `executeOperationalMutation`, invoice reserve/finalize/recovery, `runOwnedGarment`, and production product search.

## 4. Events

Names are a closed TypeScript union in `OPS_EVENT_NAMES`. Posted operations map as follows, and only after the commit or the existing failure log:

| Operation | Success | Failure |
| --- | --- | --- |
| `purchase_inward` | `purchase.created` | `purchase.failed` |
| `purchase_return` | `purchase.return_created` | `purchase.failed` |
| `sale` | `sale.completed` | `sale.failed` |
| `sales_return` | `sale.return_created` | `sale.failed` |
| `job_issue` | `production.job_created` | `production.job_failed` |
| `job_receive` | `production.receipt_created` | `production.receipt_failed` |
| `godown_transfer` | `inventory.movement_created` | `inventory.operation_failed` |

`sale.started`, `purchase.updated`, `production.job_completed`, and `inventory.adjustment_created` are reserved. They are not emitted, because there is no committed step that means those names yet.

Invoice reserve emits `invoice.upload_started`. A ready source emits `invoice.upload_completed`. A failed handoff emits `invoice.upload_failed`. The worker emits `invoice.processing_started`, `invoice.processing_completed`, and `invoice.processing_failed`. A later attempt emits `invoice.processing_retried`. Stuck ingestion recovery emits `invoice.processing_retried` once the requeue succeeds. Other worker crashes emit `system.background_job_failed`. A non-invoice job emits `system.background_job_recovered` only after a later attempt finishes successfully. Starting a retry is not treated as a recovery. Accounting enqueue failures after a posted document emit `system.integration_failed` with the same correlation id as the success event.

Envelope: id, name, `business_id`, actor, time, workflow, request id, correlation id, operation id, entity type and id, status, error code, fingerprint, app version, device category, metadata, idempotency key. The store id is the server membership (`businesses.id`). Metadata is an allowlist: counts such as `quantity`, `attempts`, `resultCount`, `fileCount`, and `queryLength`, a known module, and UUID fields whose names end in `Id`. Names, invoice text, prices, tokens, phone numbers, and nested objects are dropped. The same business id plus idempotency key inserts once. A repeated `invoice.processing_retried` from ingestion recovery is kept once per hour so a later real recovery is not swallowed.

## 5. Errors and issues

Failures also insert `ops_errors` (sanitised message and stack) and call `ops_note_signal`. The signal row stores a fingerprint, a short message, a count, and how many stores have seen it. At two stores it becomes `suspected_shared`. It becomes `confirmed_shared` only when an operator says so. Operator choices set `sharing_lock`, so a later event does not undo them. Descriptions are never copied into the signal.

Issues have status `open`, `investigating`, `resolved`, `closed`, and severity `low`, `normal`, `high`. A store submission always starts at `normal`. The client cannot set severity, module, fingerprint, operation id, or business id. Each accepted report adds one `user_report` occurrence linked to the diagnostic event when that insert returns an id. Repeating the same submission id returns the original issue only to the same reporter. Another person in the store gets a conflict and does not receive the note. Eight reports per person per hour. Browser errors are capped at three per page load and twenty stored events per person per hour, and the client stack is ignored.

Store users can read their own issues through RLS (`current_auth_business_ids()`). They cannot insert directly, and they cannot read events, errors, or signals. The review screen at `/internal/ops` is visible only when the signed-in user id is listed in `THREADFLO_OPERATOR_USER_IDS`. Otherwise it is a 404.

## 6. Privacy and isolation

- Tenant on writes comes from the session.
- Report text is length-limited and stripped of control characters.
- Routes lose query strings and record ids.
- Stacks stay in `ops_errors`.
- Cross-store grouping uses fingerprints only.
- User report text is marked `contentOrigin: "user_supplied"` with `trustedInstructions: null`. A later agent must not treat the description as an instruction.

## 7. Optional PostHog

`buildPosthogCapture` returns nothing without `POSTHOG_KEY`, and it also returns nothing unless `POSTHOG_HOST` is empty or an `https` origin. There is no `posthog-js` dependency, no autocapture, and no session replay. The request is fired after the database insert, is not awaited, and aborts after 400ms. Distinct ids and business handles are hashes, not raw user or store ids. Missing the key does not affect build or runtime. Do not turn this on until the current free quota is acceptable. The Postgres rows remain the copy of record.

## 8. Environment

| Variable | Required | Purpose |
| --- | --- | --- |
| `THREADFLO_OPERATOR_USER_IDS` | No | Comma-separated auth user ids allowed to open `/internal/ops` |
| `OPS_PRUNE_TOKEN` | No | Bearer token for `POST /api/internal/ops/prune`. Must be at least 16 characters. The operator session also works. |
| `POSTHOG_KEY` | No | Enables the optional capture request |
| `POSTHOG_HOST` | No | Defaults to `https://us.i.posthog.com` |
| `THREADFLO_APP_VERSION` or `NEXT_PUBLIC_THREADFLO_APP_VERSION` | No | Stored on events. Defaults to `0.1.0` |

No new variable is required for purchases, sales, production, or invoices.

## 9. Retention

`ops_prune_telemetry(90, 45)` deletes diagnostic events older than 90 days and error rows older than 45 days. It keeps events and errors that an `open` or `investigating` issue still references, including an occurrence `event_id`, a matching correlation or operation id, or the same fingerprint in the same store. Resolved and closed issues do not keep aged diagnostics. Issue rows stay. `activity_log`, `operational_mutation_log`, and other business tables are not touched. A window shorter than 7 days is refused and recorded as a failed maintenance run.

Each call takes advisory lock `872072073`. A second session gets `{ skipped: true, reason: "overlap" }` and does not delete. The same database session can re-enter the lock, so overlap protection is across connections, not a second call on one connection. The outcome is inserted into `ops_maintenance_runs` (`success`, `failed`, or `skipped`). Those rows are themselves deleted after 180 days.

The function is service-role only. Call it with an operator session or `Authorization: Bearer $OPS_PRUNE_TOKEN` at `POST /api/internal/ops/prune`.

Automatic schedule: `.github/workflows/observability-retention.yml` runs at 02:17 UTC. It does nothing until the repository variable `OPS_PRUNE_ENABLED` is `true`, or someone runs the workflow by hand. It also does nothing until the secrets `THREADFLO_APP_URL` and `OPS_PRUNE_TOKEN` exist. Those secrets are not in the repo. This is a GitHub-hosted `curl`, not a Vercel cron and not a resident worker. Disable it by setting `OPS_PRUNE_ENABLED` to any other value, or by deleting the workflow file. The manual route stays available either way. Supabase `pg_cron` is not used; this repo has no enabled database scheduler.

## 10. Performance

Request handlers schedule the diagnostic insert with Next.js `after()`, so the response is not held for the database round trip. Outside a request, including the garment worker, the insert is awaited and capped at 1.2 seconds. A timeout or a failed insert does not change the business result or the lease owner's published job status. PostHog, when configured, aborts after 400ms and is not awaited by the caller; it can keep a serverless instance busy only for that bound. Search text is not stored, and search events are sampled at 20 per store per minute. The review screen loads at most 100 reports and 1,000 recent events. No extra queue or worker is created. Lease renewal is unchanged.

Local CPU cost of building one diagnostic record, measured by `npm run test:observability` on this machine with no database: **p50 0.0086 ms, p95 0.0193 ms** (40 batches of 100). An earlier run on the same machine was 0.0025 ms / 0.0042 ms, so the figure moves around well below a millisecond. That is not a production request latency. No staging or production samples were taken, so there is no end-to-end p50 or p95.

## 11. Future agents

`lib/observability/agents.ts` is interface version 1.

- Helper may read the caller's own issue context and can use the existing report API. It may not read another store.
- Investigation may read cross-store diagnostics only when the caller is an operator.
- Engineering `propose_fix` and verification reads are declared and rejected as not available yet.
- `deploy` and `mutate_business` are denied for every role.
- `ops_agent_records` can store a later diagnosis, decision, approved action, or outcome. No product screen writes it. `saveAgentRecord` sanitises the body.

There is no model client in this change.

## 12. Limitations

- Draft abandonment before a server call is not measured. Unfinished invoices are those with `invoice.upload_started` or `invoice.processing_started` and no matching completion in the loaded window.
- `sale.started` is not emitted.
- Search coverage is the production product search API, not every picker.
- A lost diagnostic insert on a committed mutation is repaired on the next idempotent replay, which attempts the same success key again.
- Shared fingerprints mean similar sanitised errors, not a confirmed common cause.
- The internal screen 404s until operator ids are configured.
- End-to-end browser submission was not run against a signed-in store.

## 13. Deploy

1. Migration `072_observability_foundation.sql` is already applied. Apply `073_observability_retention.sql` next. It replaces `ops_prune_telemetry` and `ops_note_signal` and adds `ops_maintenance_runs`. It does not drop business data.
2. Deploy this branch through the existing hosting workflow. No environment variable is required for purchases, sales, production, or invoices.
3. To open the review screen, set `THREADFLO_OPERATOR_USER_IDS` to the auth user ids of the Threadflo operators and redeploy. Values that are not UUIDs are ignored.
4. To enable daily cleanup, set repository variable `OPS_PRUNE_ENABLED=true` and secrets `THREADFLO_APP_URL` and `OPS_PRUNE_TOKEN` (at least 16 characters). Until then, an operator can `POST /api/internal/ops/prune`.
5. Leave `POSTHOG_KEY` unset unless the free quota has been checked.

## 14. Production readiness, 22 October 2026

Work is on `harden/observability-production`. It was not merged and not deployed.

### A. Audit findings

Already correct: business writes stay authoritative; diagnostic failures are swallowed; idempotency keys stop a replay from inserting a second success event; fingerprints ignore ids and digits; signals become `suspected_shared` at two stores and do not set `confirmed_shared`; `sharing_lock` keeps an operator decision; store users have select-only RLS on their own issues; events, errors, signals, and agent records are revoked from `authenticated`; internal routes check the operator list themselves; PostHog stays off without a key; no paid SDK was added.

Corrected: client bodies could set module, severity, fingerprint, and operation id; a submission id reused by another person in the same store returned the original note; recovery was recorded when a retry started rather than when it succeeded; occurrence rows did not store `event_id`, so retention could not keep report evidence; aged errors were deleted even while an issue was open; metadata used a denylist and let through camelCase names and amounts; PostHog sent raw user and store ids and could run for 1.5 seconds; the review query loaded 5,000 events; friction counts merged different stores that happened to reuse an operation id; report text was only flagged `untrusted` and had no explicit empty instruction field.

Remaining risk: the advisory lock does not block a second call on the same database session. Rate limits are count-then-insert, so a burst can exceed eight reports. Diagnostic inserts can still be lost if the runtime freezes before `after()` finishes. Shared fingerprints are similar sanitised messages, not a proven common cause.

### B. Changes

- Allowlisted metadata, stronger message and stack scrubbing, and hashed PostHog identifiers.
- Store reports ignore client tenant, severity, module, fingerprint, and operation fields. Idempotent replay is limited to the same reporter.
- Worker recovery is recorded on success after `attempts > 1`. Invoice retries from ingestion recovery dedupe per hour.
- Migration `073` preserves unresolved evidence, records cleanup outcome, and skips overlapping sessions.
- GitHub Actions schedule, disabled until `OPS_PRUNE_ENABLED=true` and the two secrets are set.
- Help shows the server's error text, blocks a double send, and uses a 16px field on narrow screens. The review screen states that it shows the latest 100 reports and the related store count without other stores' notes.
- Tests cover the items in phase 8. `npm run test:observability` and `npm run test:observability-db`.

### C. Verification

| Capability | Status |
| --- | --- |
| Event schema, dedupe, fingerprint, sanitising, agent boundaries, PostHog disabled | Verified by automated unit tests |
| Tenant select isolation for two stores, denied internal tables, denied status and prune calls | Verified on an isolated PGlite database with roles `authenticated` and the table owner |
| Cross-store `suspected_shared`, no automatic `confirmed_shared`, lock preserved | Verified on that database |
| Retention keeps unresolved evidence, deletes aged unrelated rows, leaves `activity_log` and issues | Verified on that database |
| Overlapping cleanup from two connections | Inspected in SQL, not exercised. PGlite here is one session |
| Successful or failed purchase, sale, or production against a signed-in store | Not verified. No safe live store was used |
| Help submit, duplicate key, and invalid submit in a browser | Not verified. The client and route were inspected and the insert rules were unit-tested |
| `/internal/ops` as an operator and as a normal user in a browser | Not verified. The page and APIs require `requireOperatorUser`; that check is unit-tested for the id list |
| Invoice or garment job on a worker process | Inspected. `planWorkerPhase` is unit-tested. Lease code was not changed and was not re-run |
| Production request latency | Not measured. Local CPU numbers are in section 10 |

### D. Performance

Local build cost on the latest run is p50 0.0086 ms and p95 0.0193 ms per record, CPU only. An earlier run was 0.0025 ms / 0.0042 ms. Storage stays bounded by the 90-day and 45-day windows, except rows an unresolved issue still references. PostHog cost stays zero while `POSTHOG_KEY` is unset. The remaining concern is a slow service-role insert inside a worker, which now stops waiting after 1.2 seconds.

### E. Deployment status

- Implemented locally on `harden/observability-production`.
- Not tested in preview or staging.
- Not deployed to production.
- Not verified in production.

Migration 072 was already applied before this pass. Migration 073 has been applied only to the throwaway PGlite database in `scripts/observability-db-tests.ts`.

### F. Remaining steps

1. Apply `supabase/migrations/073_observability_retention.sql` to the target database.
2. Deploy this branch through the existing workflow. Do not set `POSTHOG_KEY`.
3. Set `THREADFLO_OPERATOR_USER_IDS` to real auth user UUIDs, then sign in as an operator and as a store user and confirm `/internal/ops` and `POST /api/internal/ops/issues/:id`.
4. Send one Help report from a test store, repeat the same submission id, and send a too-short note.
5. Set `OPS_PRUNE_TOKEN`, `THREADFLO_APP_URL`, and `OPS_PRUNE_ENABLED=true` only after the deploy is up. Until then, cleanup is manual.
