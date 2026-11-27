# Unified local research environment

This environment runs one Next.js application at `/internal/research`, one separate research collector, and a disposable local PostgreSQL 17 database. All accounts, source records and credentials are synthetic. It never uses the operational database or contacts provider hosts. Production and hosted previews cannot enable the local fixture mode.

## Start

Prerequisites: Node 22, npm dependencies, PostgreSQL 17 `initdb` and `pg_ctl` on PATH, and Chromium/Chrome for automated browser checks.

```sh
npm ci
npm run research:dev
# http://localhost:3190/internal/research
```

Sign in with a synthetic email and any password of at least eight characters. The research identity is Alice, with explicitly seeded grants for Synthetic Merchant One. Bob has a separate tenant; Nobody has no grants. Only identities, tenants and grants are seeded. Provider connections, collection runs, native records, profiles and comparisons are created by normal Explorer actions and the worker.

To avoid port or runtime collisions:

```sh
PORT=3196 RESEARCH_DEV_PG_PORT=55497 RESEARCH_DEV_DIR=/private/tmp/threadflo-research-review NEXT_DIST_DIR=.next-research-review npm run research:dev
```

The development directory holds the PostgreSQL data, sealing key pair, fault controls and `fixture-state.json`. The worker receives private keys and synthetic OAuth app secrets; the web process receives the public key and `research_web` login. The worker uses the distinct `research_collector` login. No owner connection is passed to either process. Use Ctrl-C to stop the stack. A fixture-state ownership lock permits one worker per development directory and safely recovers an exited worker's stale lock.

## Connect through Explorer

Select Synthetic Merchant One. The page labels all provider-shaped connections as SYNTHETIC LOCAL, including genuine adapter IDs exercised with intercepted transports.

| Provider | Explorer inputs (all invented) | Representative collections |
| --- | --- | --- |
| Original synthetic ledger | API key `synthetic-ledger-key`; company code `SYNCO` | stock items, vouchers |
| Original synthetic storefront | Start authorization → Approve (synthetic) | products, orders |
| Tally `tally.bridge` | ERP connection `syn-erp-1`; device `syn-device-1`; company GUID `syn-tally-co-0001`; as-of `2026-11-27` | items, vouchers, bills |
| Zoho `zoho.books.in` (or another fixed registered region) | Start authorization → Approve (synthetic) → select a returned authenticated organization | items, invoices, bills |
| Shopify `shopify.research` | Account host `cotton-house-fixture.myshopify.com`; Start authorization → Approve (synthetic) | orders, products |
| Razorpay `razorpay.research` | Start authorization → Approve (synthetic) | orders, payments, settlements |
| Shiprocket `synthetic.shiprocket` | Access token `fixture-shiprocket-A`; company `SYN-SR-A`; broader-token exception `SYN-APPROVED-BROADER-TOKEN` | orders, shipments |
| Delhivery `synthetic.delhivery` | Documents → upload a synthetic original shipment report → map actual report headers → interpret → enroll its authorized AWB partition; token `synthetic-delhivery-a` | report-bounded tracking |
| Meta `meta.ads` | Access token `SYN-TOKEN-A`; ad account `act_90071992547409931`; business `810000000000001` | campaigns; Insights account daily with a short date range |

Delhivery's ordinary workflow intentionally requires original report evidence. See the [provider report guide](../shiprocket-delhivery/reports.md). It does not accept arbitrary AWB cohort JSON. Another authorized report partition creates another bounded evidence set, not complete history.

After connecting, inspect Capabilities, collect a dataset, open its native records, profile fields, repeat the import and compare source fields. Content-identical repeats create observations without extra content versions. Observation provenance remains inspectable even when attribution context changes but payload does not. Source changes and incomplete scans do not replace previous complete evidence.

Use **Apply synthetic source revision** in Simulator faults to change provider-owned fixture data. Persistent logistics rate limits exercise interrupted/deferred runs; clear faults and Resume after interruption. The source-revision controls preserve stable identities. Shopify/Razorpay generations and revocation, original storefront tokens, Zoho grants, Tally jobs and source revisions, and Meta revision state survive a worker restart. Logistics revisions are deterministic from the persisted fault file. Fixture source state is local test data; it is never merchant evidence.

## Boundaries and connector ownership

`FixtureTransportRegistry` routes exact registered hosts. A missing, malformed, overlapping or unregistered host fails. Provider implementations own simulator behavior; no route falls back to a network transport. Explicit fixture mode keeps the real HTTPS egress gate closed even when live-authorization variables are present.

`WorkerConnectorRegistry` resolves local readers only for a registered local provider, an import/manage grant, a tenant's administrator-established operational business binding, and an active connection belonging to that tenant/provider. Worker-opened credentials never enter the web resolver. The provider-owned channel must also bind every submission and recovered task-status request to the device/company/query identity. An unavailable connector fails closed. The candidate's standard worker registers only the synthetic Tally channel; the separately developed production Bridge service, operational migration and Rust changes require their own review and are not silently integrated.

## Verification

```sh
npm run test:research:integration
npm run test:research:ci
```

The first command runs shared security/contract suites, every registered provider's suites and actual standard-worker Explorer collection. The second adds TypeScript, lint and relevant operational regressions. Each PostgreSQL suite owns its disposable database. Browser automation creates connections and records through the ordinary application API and UI, with a separate background worker. Reports go to `.research-ci` or `RESEARCH_ACCEPTANCE_OUTPUT_DIR`; this is local evidence, not proof of remote CI success.

There is no hosted migration or deployment in this workflow. The live research gate remains closed. Raw original downloads currently require read/export and can contain sensitive content; export grants must be reviewed accordingly. The remaining security gates are tracked in [doc 17](../17-live-research-checklist.md) and [doc 22](../22-oauth-security-hardening.md).
