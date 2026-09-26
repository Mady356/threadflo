# Threadflo accounting implementation audit

Date: 2026-09-25. Branch: `feature/accounting-outbox`. Staging project ref `zfxfdnwidxkwbznmnwoy`. No live merchant books were connected and no accounting document was posted to Zoho or Tally.

## What already existed

Provider-independent types and `AccountingConnector` live in `lib/integrations/accounting/`. Zoho Books is the only connector that talks to an API: OAuth, encrypted refresh tokens, regional API domains, organization selection, tax/account/location mappings, and outbound customer, vendor, item, invoice, bill, credit note, and vendor credit calls.

`accounting_connections`, `accounting_entity_links`, `accounting_sync_events`, `accounting_field_mappings`, and `accounting_webhook_events` are created by `supabase/migrations/008_accounting_integrations.sql`. Row level security is enabled with no authenticated policies, so the browser cannot read tokens. The service role is the only writer.

Operational sales, purchases, and returns in `lib/server/operational/mutations.ts` insert `accounting_transactions` for non-demo businesses. Job issue, job receive, and godown transfer are excluded in `ACCOUNTING_V1_EXCLUDED_OPERATIONS` and do not insert that row.

Demo businesses and the synthetic demo tenant are blocked in `app/api/integrations/accounting/enqueue/route.ts` and in `enqueueAccountingSync`.

Webhook verification in `app/api/webhooks/zoho/route.ts` stores the payload and does not change stock.

## The unsafe enqueue

Finalized worker forms call `enqueueAccountingSync` in `lib/os-store.tsx`. That function fires `POST /api/integrations/accounting/enqueue` and swallows every error.

The route then calls `AccountingService.enqueueAfterOperationalSuccess`, which used to return `enqueued: false` when Zoho was not connected. A failed fetch, a closed tab, or a missing connection dropped the accounting event after the sale or purchase had already been saved. The operational insert and the outbox insert were separate requests, so they were not one database transaction.

`enqueueSyncEvent` inserted a new row on every call. A repeated click could queue two events for one document. `syncPurchaseEntry` skipped creation only when a local entity link already existed. If Zoho created a bill and the response timed out before the link was saved, the next attempt posted a second bill.

`claimPendingSyncEvents` left a crashed worker's row in `processing` forever. Failed attempts were not written to a history table. There was no dead-letter status. The provider check allowed only `zoho_books`, so two ledgers could not be represented and a primary ledger could not be required.

## Schema mismatches

`accounting_transactions.related_entity_type` uses `sale_entry`. The outbox uses `sales_invoice`. The new trigger maps those names.

`accounting_transactions.related_entity_id` is a uuid. Browser entity ids that are not uuids cannot be inserted there. The outbox `entity_id` is text.

Migration 008 has no attempt history, no financial cache, no posting policy, and no Tally device table. `is_primary` did not exist.

## What this branch changes

`supabase/migrations/017_accounting_outbox.sql` adds:

- `awaiting_connection` and `dead_letter` statuses
- a unique open-event index so one local document has one open outbox row
- `accounting_sync_attempts`
- `is_primary`, with one primary connection per business
- `tally_prime` as a provider value
- posting policy, financial cache, and bridge device tables
- an `AFTER INSERT` trigger on `accounting_transactions` that writes the outbox row in the same transaction and skips demo businesses

The trigger is not applied on staging until that SQL is run. Until then, the JavaScript enqueue is still a separate request. It now keeps the event when no Zoho organization is selected (`awaiting_connection`) and returns the existing open row instead of inserting another.

Zoho invoice and bill sync look up `reference_number` before `POST`. A retryable lookup error returns `defer` and does not create a document. An exact reference match stores the remote id and does not `POST`.

Stale `processing` rows older than 15 minutes are returned to the queue with an instruction to reconcile first. Attempt 8 becomes `dead_letter`. Each completion records an attempt in memory, and in `accounting_sync_attempts` when that table exists.

Reports in `lib/integrations/accounting/reports.ts` return figures only from cached provider rows. An empty cache returns `figures: null`.

`TallyPrimeConnector` implements `AccountingConnector` and returns `requires_review` without sending a voucher. `tallyVoucherXml` is a download template only.

Owner accounting controls are at `/more/integrations/zoho`, using the existing threadflo screen. `/settings/integrations` redirects there. The screen says "Organization selected" only when an organization id is stored, and Tally stays "Not paired." A signed-in click-through was not completed: the local app sent `/more/integrations/zoho` to the login page, and no owner password was used.

## Still not done

These items are not production-ready and were not exercised against a real accounting company:

- Migration 017 is not applied on staging. `DATABASE_URL` is unset, so the migrator was not run.
- Sale, stock movement, and outbox are still separate PostgREST calls. The same-transaction guarantee covers `accounting_transactions` plus the outbox, after the trigger is installed. It does not wrap the sale and the stock delta.
- Confirmed customer and vendor payments are not posted. A payment mode on a sale does not mark the invoice paid.
- Inbound Zoho pagination, cursors, and report refresh are not implemented. Webhooks are stored and do not update operational stock.
- Zoho report endpoints are named in `ZOHO_REPORT_PATHS` and are not called.
- Chart of accounts, contacts, and taxes are not imported by a scheduled job.
- Posting-policy rows exist in the migration only. There is no approval screen.
- Tally pairing, company selection, offline queue, and acknowledgement parsing are not implemented. No TallyPrime installation was tested.
- No Zoho test organization was connected from this branch. No bill or invoice was created remotely.
- Cross-business denial for the new tables relies on existing RLS (no authenticated policies). It was not re-tested against staging after 017, because 017 is not applied.
- The unsigned browser opened `/more/integrations/zoho` and landed on login with that path preserved. The signed-in Owner screen, Worker purchase, and Playwright suite were not run.

## Rollback

If 017 is applied and must be removed:

```sql
drop trigger if exists accounting_transactions_outbox on accounting_transactions;
drop function if exists public.accounting_outbox_from_transaction();
```

Leave the new tables in place if outbox rows already exist. Dropping them deletes attempt history and cached reports. Do not drop `accounting_sync_events` from migration 008.
