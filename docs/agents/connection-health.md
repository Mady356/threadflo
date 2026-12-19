# Connection Health agent (first version)

Status: **design + implementation + offline tests only.** It is not activated, not deployed and has not been run against live data. It was built from the repository, then checked read-only against the Threadflo Brain on 19 December 2026 (00, 06, 07, 08 and 09; INT-AGT-001–007, INT-W01, INT-RESEARCH-08, INT-CORE-001/002). It is not one of the six approved agents. Building it was the owner's explicit instruction in chat, which the Brain has not yet recorded (see the PR).

## Purpose

This agent reads a snapshot of every connection a business has: Meta Ads, Zoho Books, Tally through Bridge, and the Shopify, Razorpay, Shiprocket and Delhivery research connections. For each connection it reports:

- a verdict: `healthy | degrading | action_required | unknown`
- a reason code and the evidence behind it
- the repository paths the rule comes from
- one concrete fix step, which names who acts (`merchant` or `founder`) and where in the app

Findings are grouped into cases by a stable fingerprint. Known webhook blind spots are listed separately. They never count as errors.

## Where it lives

| Path                                                  | What                                                                                                        |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `lib/agents/integrations/connection-health/types.ts`  | Snapshot and result types. Status vocabularies are copied from their source files, with a citation on each. |
| `lib/agents/integrations/connection-health/rules.ts`  | Thresholds, code sets, verdict per reason, rule sources and fix-step wording                                |
| `lib/agents/integrations/connection-health/engine.ts` | Pure engine: `assessConnectionHealth(snapshot)`                                                             |
| `lib/agents/integrations/shared.ts`                   | Bounded codes, timestamp parsing and fingerprints (shared with Books Posting)                               |
| `scripts/agents/integration-agents-cli.ts`            | Offline CLI. It reads one local JSON file and prints JSON.                                                  |
| `scripts/agents/connection-health.test.ts`            | Tests (node:test)                                                                                           |
| `fixtures/agents/connection-health/snapshot.json`     | Synthetic fixture with fictional IDs                                                                        |

**Why `lib/agents/integrations/` and not an existing folder.** `lib/integrations/` holds provider adapters that import Supabase, crypto and HTTP clients. A pure engine placed there would sit beside server code that it must never import. `lib/observability/` is HQ issue intake, and its `agents.ts` holds the capability model for engineering agents. Neither folder is a better fit, so the brief's location was kept.

## Input: snapshot shape

```jsonc
{
  "schemaVersion": 1,
  "businessId": "biz-…",
  "observedAt": "2026-12-19T06:00:00.000Z", // the engine's "now"; it never reads the clock
  "connections": [
    {
      "id": "…",
      "provider": "meta_ads|zoho_books|tally|shopify|razorpay|shiprocket|delhivery|other",
      "statusSource": "research_connection|accounting_connection|erp_connection|meta_ads_connection",
      "status": "…", // must be in that source's vocabulary (see below)
      "accountScope": {
        "kind": "ad_account|organisation|company|shop|merchant_account",
        "ref": "…",
      },
      "tokenExpiresAt": null, // ISO or null (unknown)
      "lastSuccessfulSyncAt": null,
      "expectedCadenceMinutes": null,
      "lastErrorCode": null,
      "lastErrorAt": null,
      "credentialState": "current|sealed_with_retired_key|unreadable|null", // research connections
      "bridge": {
        "deviceId": "…",
        "lastHeartbeatAt": null,
        "revoked": false,
        "tallyProbe": { "ok": true, "code": null, "checkedAt": "…" },
      }, // Tally only
      "webhooks": [
        {
          "topic": "app/uninstalled",
          "registered": null,
          "lastReceivedAt": null,
        },
      ],
    },
  ],
  "jobResults": [
    {
      "id": "…",
      "connectionId": "…",
      "operation": "get_payments",
      "outcome": "failed",
      "errorCode": "tally_not_running",
      "finishedAt": "…",
    },
  ],
}
```

Status vocabularies are copied as string unions, not imported:

- `research_connection`: from `lib/research/migrations/001_research_foundation.sql`
- `accounting_connection`: from `lib/integrations/accounting/types.ts` (`AccountingConnectionStatus`)
- `erp_connection`: from `lib/bridge/types.ts` (`ErpConnectionStatus`)
- `meta_ads_connection`: `connected`/`disconnected`. `lib/integrations/meta-ads/meta.ts` has no status column, so a stored row means connected.

Job outcomes are the union of `RunStatus` in `lib/research/engine.ts` and `SyncStatus` in `lib/bridge/types.ts`.

`null` always means unknown, never zero. An unparseable timestamp becomes unknown and adds a caveat. So does an event time later than `observedAt` plus 5 minutes, which is treated as clock skew. Token expiry is the exception: it is meant to be in the future.

## Rules

Each row lists the source paths that the result also cites in `ruleSources`.

| Reason code                                                                    | Verdict                     | Rule                                                                                                                                                                                                                                                                        | Source                                                                                                             |
| ------------------------------------------------------------------------------ | --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `meta_token_expired`                                                           | action_required             | `tokenExpiresAt` ≤ now, or the last error is `meta_token_expired` (Graph code 190 / 401)                                                                                                                                                                                    | `lib/integrations/meta-ads/meta.ts`                                                                                |
| `meta_token_expiring_soon`                                                     | degrading                   | Expires within **7 days**. The code stores the expiry of a long-lived token (about 60 days) but defines no warning window, so 7 days is **this agent's choice**. If expiry is `null`, a caveat is added and the verdict is not changed.                                     | `lib/integrations/meta-ads/meta.ts`                                                                                |
| `reauthorization_required`                                                     | action_required             | A research connection in `authorization_required`. The scheduler does not enqueue it.                                                                                                                                                                                       | `docs/architecture/connect-infrastructure/04-synchronization.md`, `lib/research/engine.ts`                         |
| `stale_two_cadences` / `never_synced`                                          | degrading / unknown         | Freshness is `never` without a complete run and `stale` after two cadences. Exactly two cadences still counts as fresh.                                                                                                                                                     | `docs/architecture/connect-infrastructure/04-synchronization.md`                                                   |
| `credential_rekey_pending`                                                     | degrading                   | Credential still sealed with a retired key. Run `rekey` until `rekeyed` is 0 before retiring the key.                                                                                                                                                                       | `docs/integrations/research/16-credential-operations-runbook.md`                                                   |
| `credential_unreadable`                                                        | action_required             | Credential cannot be opened (lost key, or a destroyed v1 envelope). Re-authorise. Direct status edits are refused.                                                                                                                                                          | `docs/integrations/research/16-credential-operations-runbook.md`                                                   |
| blind spot `app_uninstalled` / `authorization_revoked`                         | none                        | The Shopify `app/uninstalled` webhook and the Razorpay revoke webhook are not received. The agent lists this as a known blind spot. It is **not** an error and does not change the verdict.                                                                                 | `docs/integrations/research/shopify-razorpay/authorization.md`, `04-synchronization.md` (Webhooks: not built)      |
| `tally_not_running_burst`                                                      | action_required             | **≥ 5** `tally_not_running`/`connect_refused` job failures in 7 days. The audit recorded 42 `get_payments` failures in 7 days. The minimum of 5 is **this agent's choice**.                                                                                                 | `docs/release/bridge/tally-payment-failures.md`, `docs/bridge/IMPLEMENTATION_STATUS.md`, `lib/bridge/service.ts`   |
| `tally_not_running` / `tally_not_running_intermittent`                         | degrading / degrading       | Tally is down now, from the connection status or the heartbeat's Tally probe. Or there were 1–4 failures in 7 days. Not urgent: Brain 06 (INT-W01) says a normal offline durable Tally queue is not automatically urgent, and held entries resume when Tally answers. Only a sustained burst is `action_required`. A heartbeat alone does not prove Tally is reachable, so a heartbeat with no probe adds a caveat.                                                        | `docs/release/bridge/tally-payment-failures.md`, `lib/bridge/erp/tally.ts`, `lib/bridge/service.ts`                |
| `tally_company_review`                                                         | action_required             | `needs_attention` with `tally_company_mismatch`/`tally_company_unpinned`. This stays in review and is never auto-resumed.                                                                                                                                                   | `docs/release/bridge/tally-payment-failures.md`, `lib/bridge/service.ts`                                           |
| `tally_company_unavailable`                                                    | action_required             | `tally_no_company` / `tally_company_closed`                                                                                                                                                                                                                                 | `lib/bridge/service.ts` (`TALLY_RESUME_CODES`)                                                                     |
| `bridge_heartbeat_never_seen`                                                  | **unknown**                 | No heartbeat has ever been recorded. This is unknown, not action_required.                                                                                                                                                                                                  | `lib/bridge/types.ts`, `tally-payment-failures.md`                                                                 |
| `bridge_heartbeat_stale` / `bridge_offline`                                    | degrading / action_required | Older than **15 minutes** / **24 hours**. 15 minutes matches the `bridge_unavailable` deferral. Both thresholds are **this agent's choice**.                                                                                                                                | `04-synchronization.md`, `tally-payment-failures.md`                                                               |
| `bridge_device_revoked`                                                        | action_required             | Device revoked; pair again                                                                                                                                                                                                                                                  | `lib/bridge/types.ts`, `docs/bridge/IMPLEMENTATION_STATUS.md`                                                      |
| `zoho_oauth_refresh_failed`                                                    | action_required             | `oauth_refresh_failed`, `oauth_refresh_missing`, `reconnect_required` or `auth_failed` on the connection or on a job after the last completed job. Also fires when the status is `reconnect_required`. If the status still says `connected`, a caveat records the conflict. | `lib/integrations/accounting/providers/zoho-books/client.ts`, `…/session.ts`, `docs/zoho-books-bridge.md`          |
| `rate_limit_interrupted`                                                       | degrading                   | `rate_limit_exhausted` / `rate_limited` in the last 7 days with no completed run after it. A persistent 429 interrupts the run, and a manual retry resumes it.                                                                                                              | `docs/integrations/research/shiprocket-delhivery/evidence/foundation-results.json` (A10), `lib/research/engine.ts` |
| `unrecognised_recent_error`                                                    | degrading                   | A last error code the agent does not know, newer than the last successful sync                                                                                                                                                                                              | `04-synchronization.md`                                                                                            |
| `status_unrecognised` / `disconnected_not_monitored` / `insufficient_evidence` | unknown                     | The status is outside its vocabulary, the connection is deliberately disconnected, or there is no positive freshness evidence (for example, an unknown cadence)                                                                                                             | the vocabulary files above                                                                                         |

The verdict is the worst finding, ranked `action_required > degrading > unknown > healthy`. A connection is **healthy** only when there are no findings **and** there is positive evidence: a successful sync within two known cadences. For Tally, the heartbeat must also be fresh.

## Output

`ConnectionHealthResult` contains:

- `connections[]`: one entry per connection with `verdict`, `primaryReason`, `fix`, `findings[]` (each finding carries `fingerprint`, `evidence[]`, `ruleSources[]` and `fix`) and `caveats[]`
- `cases[]`: findings grouped by `fingerprint(businessId, provider, reasonCode)`. Example: two Meta connections that both expire soon form one case.
  - A case's `revision` changes only when the evidence of a member finding changes.
  - Re-running on the same input gives identical output.
  - The evidence holds input values, not ages, so a later `observedAt` with the same evidence keeps the same revision.
- `blindSpots[]`, `summary`, `issues[]` (input problems), and `authorizedActions: []` (always empty)

## What it never does

It never reconnects, refreshes a token, re-queues or retries a job, pauses or resumes a schedule, edits a connection or its status, sends a message, or calls a provider. It does no I/O and calls no model.

Provider error strings are data. Only a short snake_case code, matching `^[a-z][a-z0-9_]{0,63}$`, can appear in output. Anything else becomes `unrecognised_code`, and injected text is never echoed. The test suite includes an injection fixture.

## Activation

Activation is **off**. No route, worker, UI or schedule exists. The CLI reads a local file only.

Before any live use, the owner would need to approve:

1. a read-only exporter that builds the snapshot from `research.connections`, `accounting_connections`, `erp_connections`, `bridge_devices`, `sync_jobs` and the Meta Ads row (none exists yet)
2. where findings are shown, and to whom
3. the agent-choice thresholds marked above
4. a check of the fix wording and app locations against the Brain

## Limitations and what was not verified

- The fix steps name app locations from the route tree: `/more/integrations/meta-ads`, `/more/settings/bridge`, `/more/settings/bridge/zoho` and `/internal/research`. They were not checked in a browser.
- Snapshot field names are this agent's own contract, not a database export. Mapping real rows to the contract is unbuilt.
- Zoho access tokens refresh themselves, so the agent ignores `tokenExpiresAt` for Zoho and relies on refresh-failure codes.
- The rule that a "burst" is ≥ 5 failures, the 7-day Meta warning window and the heartbeat thresholds are untested against real traffic.
- Checked against the Brain on 19 December 2026. One change followed: a single Tally outage is `degrading`, not `action_required` (Brain 06, INT-W01). Fix wording and app locations still need owner review.

## Reproduce

```sh
npm run test:agents:connection-health
node --import tsx scripts/agents/integration-agents-cli.ts connection-health fixtures/agents/connection-health/snapshot.json
node scripts/ci/fast-checks.mjs agents-connection-health
```
