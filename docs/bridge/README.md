# Threadflo Bridge

> Threadflo runs the business. Bridge connects Threadflo to printers, barcodes,
> local computers and ERP/accounting systems.

Bridge is configured once and then stays out of the way. Normal work happens in
Threadflo; Bridge only needs opening when something breaks.

## Architecture

```
print.threadflo.in (web control UI)          app.threadflo.in (Threadflo)
            │  same session, same backend            │  "Print labels", "Post to accounting"
            ▼                                        ▼
        Threadflo Cloud — Next.js API routes (app/api/bridge/*) + Supabase
            │  device-token HTTPS: heartbeat + long-poll, atomic job claims
            ▼
        Bridge local agent (bridge-agent/, Tauri, Windows-first)
            ├── label printers (ZPL / TSPL)      ├── TallyPrime (XML over localhost:9000)
            ├── receipt / document printers      ├── LAN ERPs (Success ERP …)
            └── approved import/export folders
```

The browser never talks to printers or localhost services. Everything local goes
through the agent.

### Why one deployment, not a separate app

The repo is a single Next.js app (not a monorepo), deployed to one Vercel
project. Bridge lives in clearly separated namespaces inside it and is served on
its own host by middleware:

| Path | What |
|---|---|
| `app/bridge/*` | Bridge pages. Reached only via `print.threadflo.in` (middleware rewrite, header `x-threadflo-surface=bridge`). `/bridge/*` on the app host redirects to the Bridge host. |
| `app/api/bridge/*` | Web API (Threadflo session) |
| `app/api/bridge/agent/*` | Agent API (device tokens; public to middleware, authenticated per request) |
| `components/bridge/*` | Bridge UI (own CSS, `br-` prefix, Threadflo tokens) |
| `lib/bridge/*` | Service, store, connectors, labels, security |
| `supabase/migrations/053_threadflo_bridge.sql` | Tables, claim functions, RLS |
| `bridge-agent/` | Local agent (excluded from the Vercel build) |

This reuses Threadflo's auth, tenant model (`businesses`, `user_profiles`,
`inventory_locations`) and Supabase without duplicating infrastructure, and
doesn't touch the main app's pages. If the repo becomes a monorepo later,
`lib/bridge` + `components/bridge` move to `packages/` and `app/bridge` to
`apps/bridge-web` without code changes beyond imports.

## Deploying

1. Apply `supabase/migrations/053_threadflo_bridge.sql`.
2. In Vercel → project `satvaseekr-os` → Domains, add `print.threadflo.in` (CNAME to Vercel).
3. Set env vars (see `.env.example`): `BRIDGE_TOKEN_SECRET` (required),
   `BRIDGE_SECRET_ENCRYPTION_KEY`, `NEXT_PUBLIC_THREADFLO_BRIDGE_URL`,
   and `NEXT_PUBLIC_THREADFLO_AUTH_COOKIE_DOMAIN=.threadflo.in` for one sign-in
   across both hosts. Without the cookie domain, people sign in once on
   print.threadflo.in with the same Threadflo account.
4. Build and sign the agent (see `bridge-agent/README.md`) and set
   `NEXT_PUBLIC_BRIDGE_WINDOWS_URL`.

Local development: `npm run dev`, then open `http://print.localhost:3000`
(browsers resolve `*.localhost` to your machine). Without Supabase configured it
runs on a seeded demo organisation with a simulated agent that drives jobs
through the real claim/report code.

## Data model (all rows scoped by `business_id`)

| Table | Purpose |
|---|---|
| `bridge_settings` | Per-organisation settings and onboarding state |
| `bridge_devices`, `bridge_capabilities`, `bridge_connections` | Paired agents (secret hash only), what they can do, online sessions |
| `bridge_pairing_codes` | 10-minute single-use codes (hash only) |
| `printers`, `printer_profiles` | Configured printers bound to a device; language/dpi profiles |
| `label_templates` | Layout-only templates (positions in mm) |
| `print_jobs`, `print_job_attempts` | Print queue with leases, fencing and per-attempt history |
| `erp_connections`, `erp_capabilities`, `erp_mappings` | Many connections, one primary (partial unique index); encrypted credentials |
| `sync_jobs`, `sync_attempts`, `sync_cursors` | ERP / import / export queue |
| `connector_logs`, `bridge_events` | Technical log; human activity feed + audit trail |

The store layer (`lib/bridge/store.ts`) refuses any query on these tables that
doesn't filter on `business_id`. RLS is on for every table; members can read
non-secret rows of their own business; secrets are server-only.

## Print jobs

1. Threadflo calls `POST /api/bridge/print-jobs` with resolved label values and
   an `idempotencyKey` (`lib/bridge/client.ts`, `components/bridge/PrintLabelsButton.tsx`).
   A repeated key returns the existing job.
2. The job snapshots the template, so editing a template never changes queued work.
   Large requests can wait for a person ("Check large label requests" setting).
3. The agent's long-poll calls `bridge_claim_print_jobs` — `FOR UPDATE SKIP LOCKED`,
   only for printers attached to that device, never for revoked devices.
4. Progress is reported per 25-label batch; a cancel stops the agent at the next batch.
5. A lease that lapses with nothing printed is requeued; with some printed it fails
   as *interrupted* and a person chooses **Print remaining N** or **Reprint all**.
   Reports must quote the attempt number, so stale reports can't overwrite newer state.

Printing doesn't depend on the web page being open.

## ERP connectors

`lib/bridge/erp/connector.ts` defines `ThreadfloERPConnector` (connect, health
check, items, customers, suppliers, ledgers, inventory, sales, purchases, returns,
payments, receivables, payables, sync) plus capabilities. Connectors don't do
I/O: each method returns a plan — an agent instruction and how to interpret the
reply — so business mapping stays in the cloud and the agent stays thin.

| Provider | Status |
|---|---|
| TallyPrime | Health check (open companies), ledgers / parties / stock items, Sales / Purchase / Credit & Debit Note vouchers with ledger + GST mapping. Tally's errors are classified into plain-language messages. |
| Success ERP | Connection modes: Local API, ODBC, files, vendor API, custom. **Reachability check only** until the integration spec is known; every data operation throws `ErpCapabilityError`. |
| Ginesys, LOGIC, GoFrugal, Marg, BUSY, SAP B1, Dynamics, NetSuite, Other | Import/export files (vouchers written as JSON to the approved export folder). |
| Zoho Books | Already connected in Threadflo (`lib/integrations/accounting`); listed in Bridge for visibility. |

Threadflo posts to accounting with `POST /api/bridge/erp/post` (or
`postVoucher()` server-side). The caller never needs to know which ERP is underneath.

Writes are never retried automatically after an ambiguous failure (timeout after
sending, interrupted lease). Only "couldn't connect at all" errors back off and
retry (30 s, 2 min, 10 min …, up to the configured count).

## Security summary

- Same Threadflo account; roles: owner/admin manage, viewer read-only, others operate (print, retry).
- Pairing codes: 6 characters from a 31-letter alphabet, 10 minutes, single use, hashed with HMAC, per-IP throttling.
- Device secrets: 256-bit, OS keychain on the agent, sha256 on the server; 15-minute HMAC access tokens bound to `token_version`; every agent request re-reads the device, so revoking is immediate.
- Connector credentials: AES-256-GCM at rest, never returned to the browser.
- Agent network guard: loopback/private networks only, and only hosts Threadflo lists for that device. Folders need local approval.
- Audit: pairing, revocation, settings, connection and mapping changes are recorded in `bridge_events` (`audit = true`).
- Mutating web routes check `Origin`.

## Tests

```bash
npm run test:bridge     # 24 service tests (memory store) + migration tests in PGlite
cd bridge-agent/src-tauri/src/engine && rustc --edition 2021 --test mod.rs -o /tmp/t && /tmp/t   # 14 engine tests
```

## Known gaps / next steps

- Wire `PrintLabelsButton` into Purchase receive and other Threadflo screens (the
  barcode-label page has it now) and call `postVoucher` from the accounting outbox
  for Tally users.
- Document/invoice printing through the agent (PDF via the OS driver).
- ODBC in the agent; Success ERP data exchange once its spec is available.
- Supabase Realtime push to replace long-polling if poll volume becomes a cost.
- Compile, sign and publish the agent (see `bridge-agent/README.md`).
