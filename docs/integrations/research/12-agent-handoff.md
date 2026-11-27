# 12 Agent 2–5 handoff guide

Base your branch on `codex/integration-research-foundation` until it merges, then on `main`. Each agent works in its own files. Nobody needs new tables, queues or credential storage.

| Agent | Providers | Your files | Notes |
|---|---|---|---|
| 2 | Tally, Zoho | `lib/research/adapters/tally.ts`, `zoho.ts`, `scripts/research/tally-zoho-tests.mts`, and the host-side `LocalConnectorClient` for Bridge (new file, agreed with the reviewer) | Tally is a `local_connector`. Start from `examples/tally-bridge.ts`: `pending` pages, `positionKey` idempotency, declared `localTasks`. The production `LocalConnectorClient` must submit only read-only Bridge task kinds through a narrow API. It must never write to operational Bridge tables from the research worker, and never activate posting queues. Zoho: request **read** scopes only (`ZohoBooks.<module>.READ`). Do not reuse the existing connector's scope list, which includes CREATE/UPDATE. Reuse its data-centre host mapping: declare each data-centre host in `endpoints` (or a `connectionHost` pattern), with only GET read paths. |
| 3 | Shopify, Razorpay | `lib/research/adapters/shopify.ts`, `razorpay.ts`, tests | Start from `examples/shopify-graphql.ts`: `connectionHost` `{label}.myshopify.com`, a `{connection}` GraphQL endpoint guarded by `persistedQueries`, and `forbiddenPermissions` for `write_*`. Start Razorpay from `examples/razorpay-partner.ts`: partner OAuth `read_only`, with `read_write` forbidden. Plain Razorpay API keys are full-access; do not accept them without an explicit, documented exception. Payments, orders, refunds and settlements are separate datasets. |
| 4 | Shiprocket, Delhivery | `lib/research/adapters/shiprocket.ts`, `delhivery.ts`, tests | Shiprocket issues a token from email and password: declare that call as a `purpose: "auth"` POST endpoint and store only the token. Never book or cancel shipments; the guard blocks any non-declared POST. |
| 5 | Meta Ads | `lib/research/adapters/meta-ads.ts`, tests | OAuth with `ads_read` only. Insights are time-windowed: use `range` mode and declare the history window honestly. |

## Steps for a new provider

1. Read [02 contract](02-adapter-contract.md) and copy the [11 template](11-adapter-template.md).
2. Declare datasets, identity, pagination, history, incremental, deletion, consistency, sensitive paths and limitations from **verified** provider documentation.
3. Implement `validate` and `fetchPage`, then optionally `fetchRecord`, `fetchDocument`, `refreshCredentials`, `revoke` and `oauth`.
4. Authentication:
   - API key, token or basic: list input names in `auth.credentialFields`. The Explorer renders them as password inputs and the core encrypts them.
   - OAuth: implement `oauth.authorizationUrl` and `exchangeCode`. The core handles state, PKCE, encryption, reauthorization and revocation.
   - Local device: put a device or connection reference in credentials. The adapter talks to Bridge through its own read-only accessor.
5. Pagination: return `nextCursor` as an opaque JSON value (string, number or object), `null` only when the provider says the collection is finished. Add `page` for page-number APIs so missing pages are detected.
6. Partial data and limitations: set `completeness` honestly, and `truncated` or `hasMore` when the provider signals them. Put what you could not verify in `limitations`.
7. Documents: implement `fetchDocument` and set `capabilities.documents`. The core stores the original bytes.
8. Register the adapter in `lib/research/adapters/index.ts` (one import, one line).
9. Fixtures: a synthetic or sanitised transport. Never commit real merchant payloads, tokens or customer PII.
10. Run `runAdapterContract`, your own end-to-end test against a throwaway cluster, then `npm run test:research` (which must stay green).

## Reference adapters and simulators

`lib/research/adapters/examples/*` and `lib/research/simulators/examples.ts` are **synthetic reference implementations**. They are registered only in tests. Copy their patterns; do not register them in `adapters/index.ts`. Tests B03 and B06–B08 show the expected acceptance checks.

## Shared files: do not change independently

These need a coordinated change, and the Agent 1 owner or a reviewer must approve:

- `lib/research/contract.ts`: contract changes need a version decision ([02](02-adapter-contract.md#versioning-policy)).
- `lib/research/migrations/*`: add new numbered migrations only, never edit applied ones.
- `lib/research/{db,engine,records,http,profile,compare,sensitive,json,access,service,connections,audit}.ts` and `lib/research/files/*`.
- `app/api/internal/research/**`, `components/research/ResearchExplorer.tsx`.

Expected conflict-free touch points: `lib/research/adapters/index.ts` (one line per agent; resolve trivially) and your own adapter, fixture and test files.

## Live access gate

Before the first live merchant connection, the worker-only credential design in [15](15-credential-isolation.md) must be implemented.


No adapter may connect to a real merchant account until the business owner has explicitly authorized it. That requires:

- a research tenant with a consent reference;
- grants issued by `research:admin`;
- a separately authorized research database;
- provider credentials scoped read-only (or a documented, accepted exception).

Until then, test only against fixtures.
