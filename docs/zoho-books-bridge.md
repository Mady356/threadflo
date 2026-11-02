# Zoho Books through Threadflo Bridge

This feature is developed on `codex/zoho-books-bridge`. It uses Zoho's cloud API; the Windows Bridge engine, a paired computer and TallyPrime are not required. The desktop ERP screen opens the same owner-only Threadflo configuration page at `/more/settings/bridge/zoho`.

## What is implemented

After an owner or admin approves one business branch and its mappings, newly confirmed sales, posted purchases, customer collections, customer refunds, supplier payments, sales returns and purchase returns enter a durable queue automatically. A server worker processes the queue; users do not have to click Export. Each source transaction, remote operation and uncertain outcome retains its original identity. Enabling posting does not backfill historical transactions.

Customer/supplier/item links require an exact reviewed Zoho ID. Existing invoices and bills can also be linked after their party, date, total, lines, taxes and accounts match the saved Threadflo document. Linking does not post them again. Mapping changes pause automatic posting for another review. Existing Threadflo item codes, document numbers and barcodes are retained. Legacy external reference prefixes are preserved to avoid duplicating earlier exports.

Read-only pages expose the organization's customers and receivables, suppliers and payables, items and reported stock, invoices, bills, accounts, taxes and customer payments with pagination. Missing provider fields remain unavailable. This is not an opening-stock or opening-balance importer: inventory quantities and opening balances are not changed by these reads or master links.

Incoming customer payments are captured as immutable evidence. An owner explicitly reviews the original invoice, customer, account, amount and current sale revision before applying a receipt. Replay applies it once, and imported receipts are not echoed to Zoho or Tally. Initially supported incoming payments have one invoice, full allocation, INR, and no withholding, fees or refund allocation.

The initial connector supports INR books and ordinary India GST. Reverse charge, TCS/TDS, special charges, exchanges, foreign currency, and return-credit allocation to another invoice require review. Sales and purchase returns create credit notes/vendor credits against verified original documents; automatic credit applications to other invoices are not implemented. These operations record accounting; they do not initiate bank payments, send emails or print documents.

## Setup required before live acceptance

1. Create a separate Zoho Books test organization with India GST/INR and the accounts/items needed for a small acceptance set. Keep customer books separate.
2. Register a **server-based OAuth client** in the appropriate [Zoho API Console](https://api-console.zoho.com/). Authorize the exact callback URL for the deployment being tested, such as `https://app.threadflo.in/api/integrations/zoho/callback`. Preview deployments need their own exact registered callback. Enable additional data centers in Zoho's client configuration when required, and choose the organization's data center on Threadflo's connect screen.
3. Configure the following only in protected **server** environment variables:
   - `ZOHO_CLIENT_ID`
   - `ZOHO_CLIENT_SECRET`
   - `ZOHO_REDIRECT_URI` (the exact registered callback)
   - `ZOHO_TOKEN_ENCRYPTION_KEY` (32 random bytes, base64; generate with `openssl rand -base64 32`). Keep it stable and backed up securely; replacing it makes existing encrypted tokens unreadable.
   - Existing Supabase server credentials (`NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`) for the reviewed target project.
4. Apply `supabase/migrations/081_bridge_zoho_books.sql` after the existing migration chain. This migration adds the queue, operation evidence, reviewed receipt application and tenant guards. It does not backfill or create accounting documents. Do not run local fixture scripts against a hosted database.
5. Deploy this branch to an approved test deployment. Production has not been changed by this implementation task.
6. Sign in as the business owner/admin, open **More → Settings → Threadflo Bridge → Zoho Books**, connect OAuth and select the actual test organization. Save the chosen Threadflo branch with posting paused. Review the exact customer, supplier, item, sales/purchase/cash/bank account and GST tax/group mappings. Link pre-existing invoices/bills before enabling new transaction posting.
7. Set up one of the worker options below, then explicitly approve the mappings and enable automatic posting. Verify the complete test set and replay/restart behavior in Zoho before any customer rollout.

OAuth tokens remain encrypted on the server. The callback is bound to the current owner, business, state and selected data center. An organization/data-center identity cannot change after linked history exists. There is no full-access/delete/email scope.

## Automatic worker

Configure one of these on the server; neither is installed automatically by applying the migration:

- **Managed Node process:** provide the same protected server credentials and run `npm run bridge:cloud:worker`. It drains up to five jobs every 30 seconds. For a bounded run use `npm run bridge:cloud:worker -- --once`. The script deliberately does not load a production `.env` file implicitly.
- **Protected scheduler:** set `BRIDGE_CLOUD_WORKER_SECRET` (or `CRON_SECRET`) and call `GET /api/bridge/cloud/worker` with `Authorization: Bearer <secret>`. The route rejects unauthenticated requests and returns a bounded summary. Inject the secret from the scheduler's protected configuration; do not put it in a URL or browser bundle. Configure the schedule on the deployment platform. No production cron configuration is added by this branch.

Run only trusted workers with the service role. A transactional claim serializes work per connection and expires after ten minutes. A durable request hash is stored before every write. An ambiguous write is never blindly retried: recheck the retained job, reconcile the existing remote record, and keep its original reference. If Zoho has no matching record after an uncertain write, the job remains blocked for operator investigation rather than risking a duplicate. A failed read also prevents creating a replacement.

## Verification and remaining release gate

Local verification uses a simulated Zoho API plus a real isolated loopback PostgreSQL database containing the full migration chain. Tests cover all seven posting kinds, exact read-back, lost responses, simultaneous workers, historical links, scope/role changes, immutable identities, incoming receipt replay/echo suppression, and unchanged codes/barcodes. Browser tests use the existing development-only owner fixture, not production login credentials. They cover unconfigured setup, reviewed mapping pagination, approval gates, uncertain-job rechecks, mobile/desktop widths and recoverable load failure. Existing Tally and desktop regressions are checked separately.

Commands:

```sh
npm run test:accounting
npm run test:zoho
# Only after bootstrapping a disposable loopback DB with the full schema:
THREADFLO_ZOHO_TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:55449/threadflo_zoho_isolated_example npm run test:zoho:db
# Against a credential-free local server, never a customer deployment:
THREADFLO_ZOHO_BROWSER_TEST=1 PLAYWRIGHT_SKIP_WEBSERVER=1 PLAYWRIGHT_BASE_URL=http://127.0.0.1:3161 npm run test:zoho:e2e
```

`.github/workflows/zoho-books.yml` repeats the credential-free unit, full-schema PostgreSQL, desktop and browser checks on the feature branch and pull requests. It cannot prove live OAuth permissions or real Zoho response behavior.

No Zoho account/OAuth client was available during implementation. **Live OAuth, region/organization selection, account/GST mappings and actual provider write/read/replay acceptance remain required before customer release.** Use one acceptance transaction per kind and retain its IDs; recheck those same transactions rather than creating new test duplicates. Validate credit-note/vendor-credit behavior against the chosen organization's settings and reconcile balances before enabling a customer branch. Windows installer distribution still follows Bridge's separate signing/release checklist.

Provider references: [OAuth](https://www.zoho.com/books/api/v3/oauth/), [REST v3](https://www.zoho.com/books/api/v3/introduction/), [invoices](https://www.zoho.com/books/api/v3/invoices/), [bills](https://www.zoho.com/books/api/v3/bills/), [customer payments](https://www.zoho.com/books/api/v3/customer-payments/), [vendor payments](https://www.zoho.com/books/api/v3/vendor-payments/), [credit notes](https://www.zoho.com/books/api/v3/credit-notes/), [vendor credits](https://www.zoho.com/books/api/v3/vendor-credits/).
