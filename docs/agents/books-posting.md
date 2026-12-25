# Books Posting agent (first version)

Status: **design + implementation + offline tests only.** Not activated, not deployed, not run against live data. It was built from the repository, then checked read-only against the Threadflo Brain on 19 December 2026 (00, 06, 07, 08 and 09; INT-AGT-001–007, INT-W01, INT-RESEARCH-08, INT-CORE-001/002). It is not one of the six approved agents. Building it was the owner's explicit instruction in chat, which the Brain has not yet recorded (see the PR).

## Purpose

Reads a snapshot of accounting outbox entries headed for Tally (through Bridge) and Zoho Books, and for each entry that is not done or normally in flight produces a classified failure and a proposed next step for a human:

`uncertain_outcome_needs_readback | company_mismatch_or_unpinned | mapping_changed_review | auth_expired | target_not_running | validation_rejected | unknown`

Entries are grouped by fingerprint (business, connection, classification, resend policy) so a human sees one proposal per group.

## Safety rules (non-negotiable in the engine and the tests)

| Rule                                                                                                                                                                            | Source                                                                                                                                                                                                                                                                                                                                                   |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| An uncertain financial write is **never** proposed for resend. The proposal is "read back in the books first"; `resend` is `"never"`.                                           | `docs/bridge/IMPLEMENTATION_STATUS.md` ("Uncertain financial writes require read-back and are never automatically resent"), `docs/release/bridge/tally-payment-failures.md`, `docs/zoho-books-bridge.md` ("An ambiguous write is never blindly retried"), `lib/bridge/service.ts` `AMBIGUOUS_WRITE_ERRORS`, `lib/integrations/accounting/sync-engine.ts` |
| Company mismatch or unpinned company stays in review and is never auto-resumed.                                                                                                 | `docs/release/bridge/tally-payment-failures.md`, `docs/bridge/IMPLEMENTATION_STATUS.md` ("Changed company/device scope blocks work"), `supabase/migrations/081_bridge_zoho_books.sql` (organisation guard)                                                                                                                                               |
| A mapping change pauses posting until reviewed.                                                                                                                                 | `docs/zoho-books-bridge.md` ("Mapping changes pause automatic posting for another review"), `081_bridge_zoho_books.sql` (`reviewed_at` cleared, `review_mappings_first`)                                                                                                                                                                                 |
| Only an entry whose outcome is **known not written** (`outcomeUncertain: false`) can ever get `resend: "after_fix_by_owner"`. Unknown certainty is treated as possibly written. | `docs/architecture/connect-infrastructure/00-summary.md` (abstain), sources above                                                                                                                                                                                                                                                                        |

A seeded property test generates 2,000 entries across every outbox, state, code and pin combination and asserts these rules.

## Where it lives

| Path                                              | What                                                                |
| ------------------------------------------------- | ------------------------------------------------------------------- |
| `lib/agents/integrations/books-posting/types.ts`  | Snapshot/result types; outbox state machines copied with citations  |
| `lib/agents/integrations/books-posting/engine.ts` | `assessBooksPosting(snapshot)`; code sets, precedence and proposals |
| `lib/agents/integrations/shared.ts`               | Bounded codes, fingerprints (shared with Connection Health)         |
| `scripts/agents/integration-agents-cli.ts`        | Offline CLI (`books-posting <file>`)                                |
| `scripts/agents/books-posting.test.ts`            | Tests, including the CLI                                            |
| `fixtures/agents/books-posting/snapshot.json`     | Synthetic fixture                                                   |

Home: see the Connection Health guide; `lib/integrations/accounting/` and `lib/bridge/` are server modules with database imports, so the pure engine stays apart under `lib/agents/integrations/` and imports nothing from them.

## Input: snapshot shape

```jsonc
{
  "schemaVersion": 1,
  "businessId": "…",
  "observedAt": "…",
  "targets": [
    {
      "connectionId": "…",
      "provider": "tally|zoho_books",
      "connectionStatus": "…", // tally: ErpConnectionStatus; zoho: AccountingConnectionStatus
      "lastErrorCode": null,
      "companyPin": "pinned|unpinned|mismatch|null", // Tally company GUID / Zoho organisation
      "currentMappingVersion": "…|null",
      "mappingsReviewed": true, // Zoho: bridge_cloud_settings.reviewed_at is set
      "postingEnabled": true,
    },
  ],
  "entries": [
    {
      "id": "…",
      "connectionId": "…",
      "outbox": "bridge_financial_outbox|bridge_purchase_outbox|bridge_sale_outbox|sync_jobs|bridge_cloud_outbox|accounting_sync_events",
      "kind": "voucher|invoice|bill|credit_note",
      "state": "…", // must be in that outbox's state machine
      "attempts": 0,
      "lastErrorCode": null,
      "outcomeUncertain": null, // true | false (known not written) | null (unknown)
      "isIdempotent": null, // sync_jobs only: reads are idempotent
      "companyPin": null,
      "mappingVersion": null,
    },
  ],
}
```

State machines (copied, not imported):

| Outbox                       | States                                                                                 | Source                                                        |
| ---------------------------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| `bridge_financial_outbox`    | pending, checking, queued, blocked, linked                                             | `supabase/migrations/074_bridge_settlements_returns.sql`      |
| `bridge_purchase_outbox`     | pending, checking, queued, blocked                                                     | `supabase/migrations/071_bridge_purchase_automation.sql`      |
| `bridge_sale_outbox`         | pending, queued, blocked                                                               | `supabase/migrations/064_bridge_automation_documents.sql`     |
| `sync_jobs` (Tally job)      | queued, running, completed, failed, paused, cancelled                                  | `lib/bridge/types.ts` `SyncStatus`                            |
| `bridge_cloud_outbox` (Zoho) | pending, processing, completed, blocked, uncertain                                     | `supabase/migrations/081_bridge_zoho_books.sql`               |
| `accounting_sync_events`     | pending, processing, synced, failed, requires_review, awaiting_connection, dead_letter | `lib/integrations/accounting/types.ts` `AccountingSyncStatus` |

Tally outboxes are only accepted for a `tally` target and Zoho outboxes for a `zoho_books` target; anything else is an input issue. Kind mapping used by the fixture: Tally sales/purchases/receipts/payments/returns are `voucher` (or `bill` for purchases); Zoho invoices are `invoice`, bills `bill`, credit notes and vendor credits `credit_note`; Zoho receipts/payments are `voucher`. `lib/bridge/erp/*` connectors return plans, not states, so they contribute error codes (`lib/bridge/erp/tally.ts`), not a state machine.

## Classification

Precedence, first match wins; other matching causes are listed in `alsoObserved`:

1. **uncertain_outcome_needs_readback**: `outcomeUncertain: true`, Zoho state `uncertain`, or a non-idempotent entry with `timeout`, `interrupted`, `http_error`, `response_incomplete`, `response_too_large`, `submission_uncertain`, `reconciliation_not_found`, `reconciliation_lookup_unverified` (`lib/bridge/service.ts`) or `write_uncertain`, `network_error`, `provider_5xx` (`lib/integrations/accounting/sync-engine.ts`). A done state with `outcomeUncertain: true` is still classified here.
2. **company_mismatch_or_unpinned**: entry or target pin `unpinned`/`mismatch`, or `tally_company_mismatch`, `tally_company_unpinned`, `cloud_operation_conflict`, `org_unauthorized`.
3. **mapping_changed_review**: entry mapping version ≠ target's current version, target `mappingsReviewed: false`, or `review_mappings_first`. Unknown versions add a caveat, not a finding.
4. **auth_expired**: `oauth_refresh_failed`, `oauth_refresh_missing`, `reconnect_required`, `auth_failed`, `not_connected`, `cloud_lease_or_approval_expired`; target `reconnect_required`; state `awaiting_connection`.
5. **target_not_running**: `tally_not_running`, `tally_no_company`, `tally_company_closed`, `connect_refused`, `bridge_unavailable`, or target `needs_attention` with one of those.
6. **validation_rejected**: `validation_error`, `tax_mapping_missing`, `item_unlinked`, `org_missing`, `tally_rejected`, `tally_missing_ledger`, `tally_missing_item`, `tally_period_closed`, `tally_duplicate`, `tally_master_bootstrap`, `reconciliation_conflict`.
7. **unknown**: anything else not done and not cleanly in flight, including states outside the outbox's machine.

Done states (`linked`, `completed`, `synced`) and `cancelled` are counted, not classified. In-flight states (`pending`, `checking`, `queued`, `running`, `processing`) with no cause are counted as normal queue work.

## Output

`BooksPostingResult`: `entries[]` (classification, `alsoObserved`, evidence, `ruleSources`, proposal `{actor, where, step, resend}`, caveats), `groups[]` (`fingerprint`, `revision`, `entryIds`, proposal), `summary`, `issues[]`, and `authorizedActions: []`. `revision` changes only when a member's evidence changes; identical input gives identical output.

## What it never does

Never posts, resends, retries, resumes, links, unblocks or edits an outbox entry, mapping or connection; never calls Tally, Bridge or Zoho; no I/O; no model calls. Error strings are data: only bounded snake_case codes reach the output, anything else becomes `unrecognised_code` (injection test included).

## Activation

**Off.** No route, worker, UI or schedule. Live use would need owner approval for: a read-only snapshot exporter over the six outboxes and their targets (including a real mapping-version source: today Zoho exposes `reviewed_at`, Tally has no mapping version column, so `currentMappingVersion` would have to be derived), where proposals are shown and to whom, and Brain review of the wording.

## Limitations and what was not verified

- `mappingVersion`/`currentMappingVersion` and `companyPin` are contract fields, not existing columns; their derivation is unbuilt.
- Code lists were read from the source at the base commit; new provider codes will fall to `unknown` (safe: `resend: "never"`).
- `tally_duplicate` is treated as a validation rejection; an owner should still confirm in Tally whether the existing voucher is the same document.
- Checked against the Brain on 19 December 2026. No conflict was found: uncertain writes are read back first and never resent, which matches INT-AGT-004 (never invent a balancing adjustment) and INT-W01 (an LLM never writes Tally). No live provider responses were used.

## Reproduce

```sh
npm run test:agents:books-posting
node --import tsx scripts/agents/integration-agents-cli.ts books-posting fixtures/agents/books-posting/snapshot.json
node scripts/ci/fast-checks.mjs agents-books-posting
```
