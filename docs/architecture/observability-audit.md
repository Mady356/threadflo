# Observability audit

Audit date: 21 October 2026. Baseline: `main` at `58b0071`. This pass inspected the committed application, not the unrelated uncommitted bridge and vision work in the main working tree. The 22 October hardening pass is recorded in `observability-and-agent-foundation.md`, section 14. The applied foundation migration is `072_observability_foundation.sql`. Retention and the security fixes are `073_observability_retention.sql`.

## Already available

**Business audit.** `activity_log` and `raw_data_events` (migrations 002 and 004) record entity, actor, action, and payloads. `services/eventService.ts` writes both. `lib/events.ts` and `lib/operational-events.ts` shape in-memory operational events for product history. These are business records. They are not a safe place for optional diagnostics: payloads can contain invoice and customer data, and a failed insert is part of the business write.

**Posted-operation reliability.** Migration 012 adds `operational_idempotency_keys` and `operational_mutation_log`. `executeOperationalMutation` commits sale, purchase, return, job issue, job receive, and godown transfer through Postgres functions, then records failures with `logOperationalFailure`. Tenant identity comes from `requireOperationalActor`, not from the client. Replay of a committed idempotency key returns the saved snapshot.

**Workers.** Garment and invoice jobs use database leases, heartbeats, claim tokens, and attempt history (migrations 031 and 032). `runOwnedGarment` renews the lease and will not mark a replacement worker's job failed. Bridge print and sync jobs have their own lease and retry path. Communications has a separate worker. None of that is replaced here.

**Domain telemetry that should stay put.** `intelligence_runs.metrics` stores timings and counts without question text. `vision_usage` counts OCR for the month. `comms_audit` and `intelligence_audit` are module audits. `runtimeFailure` already turns model errors into safe codes. `PerformanceDiagnostics` and `instrumentRoute` / `perfSpan` sample latency in development. They are not a durable product-analytics store.

**Auth and isolation.** Supabase SSR sessions, business membership, and role checks. RLS helpers `current_auth_business_ids()` and `user_can_access_business_group()`. Service-role writes for operational mutations. There is no platform-admin role.

**Hosting.** `vercel.json` sets region `sin1` only. There is no cron and no function timeout override. Long work runs in Node worker scripts, not in a Vercel function.

**Tests.** Script-style `node:assert` tests invoked from `package.json`. CI in this repo is the Bridge Windows workflow, not a full application pipeline.

## Missing

- A typed diagnostic event with correlation, status, and an idempotency key, separate from the business audit.
- Error fingerprints and a place for stack traces that store users cannot read.
- A tenant-scoped issue report, an in-app way to send one, and an internal review screen.
- Friction queries for failure rate, retries, unfinished invoice uploads, and handoff failures after a successful post.
- Versioned permission boundaries for future agents.

No PostHog, Sentry, Datadog, or application OpenTelemetry client is integrated. `@opentelemetry/api` appears only as a transitive dependency.

## Do not add

Another audit table for posted stock movements, another job queue, a paid APM, a session-replay SDK, or a ticketing product. `activity_log` stays the business history. `operational_mutation_log` stays the mutation failure log. Lease ownership stays in the existing worker tables.

## Storage and performance

Diagnostic rows are written after the business commit, one row per committed or failed mutation, invoice transition, or worker outcome. Search completion is capped at 20 events per store per minute and does not store the query. Optional PostHog delivery is not awaited. Events are pruned after 90 days and error rows after 45 days. Migration 073 keeps diagnostic rows that an open or investigating issue still references. Issues are kept.

The extra write is on the order of one indexed insert after the existing idempotency commit. It is skipped entirely when the service role is not configured, and a failed insert does not roll back or fail the business operation.

## Proposed shape

New tables landed in `072_observability_foundation.sql`, keyed by `businesses.id` (the same tenant key as `operational_mutation_log`). The number moved from 071 because bridge purchase automation already owned 071. Authenticated users can select only their store's issues. Events, errors, fingerprints, and future agent notes are service-role only.

No new paid service is required. PostHog is optional, off unless `POSTHOG_KEY` is set, and is not on the critical path.

## Cost

Postgres storage is the only required cost and is bounded by retention. PostHog's free quota changes; do not set the key until that quota is confirmed. The application does not start a paid plan, attach a card, or load a session-replay SDK.
