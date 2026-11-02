# Accounting deployment

Work is on `feature/accounting-outbox`. Do not deploy live posting until a business administrator has approved the tax, account, and location mappings and has named one primary accounting provider.

## Apply on staging

Open the SQL editor for project `zfxfdnwidxkwbznmnwoy` and run `supabase/migrations/017_accounting_outbox.sql`.

Confirm the address bar contains `zfxfdnwidxkwbznmnwoy`. The script expects `businesses`, `business_groups`, and `accounting_transactions` from earlier migrations.

`npm run staging:apply-migrations` cannot run until `DATABASE_URL` is set, and it must stay pointed at staging.

## What is safe to turn on

Server environment variables stay server-only: `ZOHO_CLIENT_ID`, `ZOHO_CLIENT_SECRET`, `ZOHO_REDIRECT_URI`, `ZOHO_TOKEN_ENCRYPTION_KEY`, `ZOHO_WEBHOOK_SECRET`. None of them are `NEXT_PUBLIC_`.

Demo businesses and the synthetic demo tenant stay blocked in the enqueue route. The database trigger also skips `business_groups.is_demo`.

After 017 is applied, a non-demo purchase or sale that inserts `accounting_transactions` also inserts one open `accounting_sync_events` row. If Zoho is down, the purchase remains saved and the event stays `pending` or `awaiting_connection`.

## What must stay off

Do not connect a live merchant Zoho organization from this branch.

Do not set a Tally bridge as paired. `TallyPrimeConnector` will not post, and live Tally compatibility has not been tested.

Do not treat `/more/integrations/zoho` "Organization selected" as proof that a bill was created. That label means an organization id is stored. Sync counts come from outbox rows. `/settings/integrations` redirects to that screen.

## Verification that was actually run

`npm run test:accounting` uses `ACCOUNTING_USE_MEMORY=1`. It does not call Zoho or Tally and does not write to staging.

No remote bill id was recorded, because no test organization credentials were used.

## Rollback

See the rollback SQL in `docs/audits/THREADFLO_ACCOUNTING_IMPLEMENTATION.md`. Removing the trigger stops new outbox rows from being created with `accounting_transactions`. It does not undo sales or purchases.
