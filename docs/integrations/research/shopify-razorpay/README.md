# Shopify and Razorpay commerce research

INT-RESEARCH-05, Option B. This PR incorporates foundation revision `dd2622ab10237f0591039d7d216effeafe3affe5` and uses its worker-owned credential envelopes, queues and egress gate. The adapters use real documented protocol shapes and hostnames. The local worker answers provider requests from fixtures under an explicit loopback-only mode. The production gate remains closed in this phase. No merchant, merchant sandbox, hosted data store or live provider connection was used.

| Evidence status | Current result |
| --- | --- |
| Implemented provider-compatible code | Shopify standalone authorization, offline rotation and Admin GraphQL 2026-10. Razorpay Partner Payments OAuth, rotation/revocation and versioned GET collections. |
| Synthetic transport verified | Signed callbacks and merchant binding, 19 Shopify and 11 Razorpay collections, worker lifecycle, range/checkpoint handling, masking, shared PDF/CSV import and E01–E15. |
| Documented only | Shopify managed/embedded installation, remote uninstall and billing or asset retrieval requiring additional gates. Razorpay POS/Route access and issuer behavior outside the documented Payments OAuth grant. |
| Provider registration blocked | Shopify app configuration and approval, Razorpay partner application and enablement, reviewed callback/worker deployment. |
| Merchant access blocked | Merchant consent, history and protected-data approvals, entitlement and field validation, real exports and settlement proof. |
| Unsupported in this revision | Any commerce writes, arbitrary GraphQL, provider-generated invoice endpoints, arbitrary asset URLs, Shopify bulk jobs and automatic source merging. |
| Live verified | Zero. Public schema validation is an offline compatibility check. |

Read the [endpoint, field and coverage matrices](coverage.md), [E01–E15 results](experiments.md), [cross-provider reference dictionary](references.md), and [authorization and sandbox checklist](authorization.md).

## Acceptance

Node 22 and local PostgreSQL 17 are required. PostgreSQL is disposable. The tests call only injected fixture transports.

```bash
node --import tsx scripts/research/commerce-tests.ts
npm run test:research
./node_modules/.bin/tsc --noEmit --incremental false
```

The provider contract suites passed 23 Shopify and 15 Razorpay checks. The shared suite passed 45/45. The provider integration suite exercises state replay and substitution, missing or invalid HMAC, wrong Shopify domain, duplicate and stale callback parameters, wrong account, write grants, guarded endpoints, offline renewal and remote Razorpay revoke, Shopify historical scope and date-window boundaries, nested pagination, partial data, exact minor units and identifiers, interrupted checkpoint resume, QR payment relationships, masking and original document checksums. The public Shopify schema validated all 47 persisted operations with zero invalid selections and zero deprecated selections. The two previous synthetic Razorpay paths for identity and fee-invoice retrieval were removed.

### Reproduce offline GraphQL validation

The Shopify project's codegen preset documents the public versioned schema source. Download it without credentials, then validate it offline. An introspection check against the documentation service cannot establish merchant entitlements or provider behavior. [Shopify codegen preset](https://github.com/Shopify/shopify-app-js/tree/main/packages/api-clients/api-codegen-preset)

```bash
schema_dir="$(mktemp -d)"
npm install --prefix "$schema_dir" --no-save graphql@16.14.2
node -e 'process.stdout.write(JSON.stringify({query:require(process.argv[1]).getIntrospectionQuery({descriptions:false})}))' "$schema_dir/node_modules/graphql" > "$schema_dir/query.json"
curl --fail --silent --show-error -H 'Content-Type: application/json' -H 'Accept: application/json' \
  --data-binary @"$schema_dir/query.json" https://shopify.dev/admin-graphql-direct-proxy/2026-10 -o "$schema_dir/admin.json"
node --import tsx scripts/research/shopify-schema-check.cjs "$schema_dir/admin.json" "$schema_dir/node_modules/graphql"
```

Reviewed introspection response SHA-256 `ac0814267a91bca845b1e2ef46fbed0b14d2e7cb95c9095b62c92fddff6f2e46`.

### Exercise the local Explorer

Start `npm run research:dev` and sign into the local development session at `http://localhost:3190/internal/research`. Select Synthetic Merchant One. Choose Shopify and enter `cotton-house-fixture.myshopify.com`, then start authorization and click **Approve (synthetic)**. Repeat for Razorpay, which has no host field. In Connections, open each provider's Capabilities and select **Collect (full)** for Shopify Orders and Razorpay Payments or Settlement reconciliation. The regular worker handles token exchange, validation, collection and persistence. Local approval uses an in-app callback. The worker fixture dispatcher has no network fallback for unknown URLs. Do not open the fixture hostnames in a browser. A 1540 × 1000 Playwright Chromium run exercised both UI approvals, queued both collections, opened persisted records, and observed zero browser provider requests or Research API errors.

## Shared integration review

The foundation review points are limited to an optional sealed `callbackQuery` argument, a canonical callback route for provider adapters, local fixture consent/dispatch, worker-only app-secret checks and fail-closed fixture gating. Existing synthetic adapters and their original callback remain compatible. The shared acceptance gate keeps exact baseline comparisons apart from the registered adapters and optional callback argument. Production callback metrics and concurrent refresh fencing need foundation review before a live trial. The branch-specific Vercel rule keeps Git auto-deployment disabled.

## Proposed Brain update for INT-RESEARCH-05

> Option B provider compatibility checkpoint. Shopify 2026-10 GraphQL queries pass offline public-schema validation. Shopify standalone signed callback and expiring offline rotation, plus Razorpay read-only partner authorization, rotation and revocation, pass fixture tests through the worker. Both providers collect through the local Explorer. No live merchant results exist. POS/Route, original media/financial downloads, partner entitlements and overlapping provider status history remain bounded or pending. Keep INT-CORE-003 open and preserve research-only evidence.
