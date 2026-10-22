# Observability and agent foundation

Implemented on `feat/observability-foundation`. This is the diagnostic layer. It does not post stock, talk to a model, or change a deployment.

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
| Migration | `supabase/migrations/071_observability_foundation.sql` |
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

Invoice reserve emits `invoice.upload_started`. A ready source emits `invoice.upload_completed`. A failed handoff emits `invoice.upload_failed`. The worker emits `invoice.processing_started`, `invoice.processing_completed`, and `invoice.processing_failed`. A later attempt emits `invoice.processing_retried`. Stuck ingestion recovery emits `invoice.processing_retried` once the requeue succeeds. Other worker crashes emit `system.background_job_failed`. A reclaimed non-invoice attempt emits `system.background_job_recovered`. Accounting enqueue failures after a posted document emit `system.integration_failed` with the same correlation id as the success event.

Envelope: id, name, `business_id`, actor, time, workflow, request id, correlation id, operation id, entity type and id, status, error code, fingerprint, app version, device category, metadata, idempotency key. The store id is the server membership (`businesses.id`). Metadata keeps short numbers, booleans, and short strings. Names, invoice text, prices, tokens, and stacks are dropped. The same business id plus idempotency key inserts once.

## 5. Errors and issues

Failures also insert `ops_errors` (sanitised message and stack) and call `ops_note_signal`. The signal row stores a fingerprint, a short message, a count, and how many stores have seen it. At two stores it becomes `suspected_shared`. It becomes `confirmed_shared` only when an operator says so. Operator choices set `sharing_lock`, so a later event does not undo them. Descriptions are never copied into the signal.

Issues have status `open`, `investigating`, `resolved`, `closed`, and severity `low`, `normal`, `high`. Each accepted report adds one `user_report` occurrence. Repeating the same submission id returns the original issue. Eight reports per person per hour. Browser errors are capped at three per page load and twenty stored events per person per hour, and the client stack is ignored.

Store users can read their own issues through RLS (`current_auth_business_ids()`). They cannot insert directly, and they cannot read events, errors, or signals. The review screen at `/internal/ops` is visible only when the signed-in user id is listed in `THREADFLO_OPERATOR_USER_IDS`. Otherwise it is a 404.

## 6. Privacy and isolation

- Tenant on writes comes from the session.
- Report text is length-limited and stripped of control characters.
- Routes lose query strings and record ids.
- Stacks stay in `ops_errors`.
- Cross-store grouping uses fingerprints only.
- User report text is marked untrusted for any future agent (`projectAgentIssue`).

## 7. Optional PostHog

`buildPosthogCapture` returns nothing without `POSTHOG_KEY`. There is no `posthog-js` dependency, no autocapture, and no session replay. The request is fired after the database insert and is not awaited. Missing the key does not affect build or runtime. Do not turn this on until the current free quota is acceptable. The Postgres rows remain the copy of record.

## 8. Environment

| Variable | Required | Purpose |
| --- | --- | --- |
| `THREADFLO_OPERATOR_USER_IDS` | No | Comma-separated auth user ids allowed to open `/internal/ops` |
| `OPS_PRUNE_TOKEN` | No | Bearer token for `POST /api/internal/ops/prune` |
| `POSTHOG_KEY` | No | Enables the optional capture request |
| `POSTHOG_HOST` | No | Defaults to `https://us.i.posthog.com` |
| `THREADFLO_APP_VERSION` or `NEXT_PUBLIC_THREADFLO_APP_VERSION` | No | Stored on events. Defaults to `0.1.0` |

No new variable is required for purchases, sales, production, or invoices.

## 9. Retention

`ops_prune_telemetry(90, 45)` deletes diagnostic events older than 90 days unless a report occurrence points at them, and error rows older than 45 days. Issues stay. The function refuses a window shorter than 7 days. Call it with the operator session or `Authorization: Bearer $OPS_PRUNE_TOKEN`. It is not on a Vercel cron, so it does not run until something calls it.

## 10. Performance

Critical paths do not wait on PostHog. Search text is not stored, and search events are sampled. No extra queue or worker is created. Indexes match the review queries: events by time and by store, issues by store and status, fingerprints by primary key. Lease renewal is unchanged.

This pass did not measure production latency. The added work on a successful post is one insert after the existing commit. A failed insert is discarded.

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

1. Apply `supabase/migrations/071_observability_foundation.sql` to the target database. It is additive.
2. Deploy the branch. No environment variable is required.
3. To open the review screen, set `THREADFLO_OPERATOR_USER_IDS` to the auth user ids of the Threadflo operators and redeploy.
4. Optionally schedule `POST /api/internal/ops/prune` with `OPS_PRUNE_TOKEN`.
5. Leave `POSTHOG_KEY` unset unless the free quota has been checked.
