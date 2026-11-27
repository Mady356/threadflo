# 02 Versioned adapter contract (v1, revised before freeze)

Source of truth: [`lib/research/contract.ts`](../../../lib/research/contract.ts). `RESEARCH_CONTRACT_VERSION = "1"`.

The v1 surface was revised on 2026-11-27, before any provider adapter existed, after the conditional review (findings 2–6). The revision:

- replaced `allowedHosts`, `authEndpoints` and `readPostEndpoints` with explicit `endpoints` rules;
- added `connectionHost`, `forbiddenPermissions`, `discoverDatasets`, `localTasks` with `ctx.local`, `pending` pages and `positionKey`;
- changed `HttpResponse` to include exact `bytes`, and `DocumentResult` to carry a `checksum`.

From the freeze onward, breaking changes bump the version (see [policy](#versioning-policy)).

## Interface

```ts
interface ResearchAdapter {
  manifest: AdapterManifest;
  validate(ctx): Promise<AccountIdentity>;                 // required: credentials, account identity, accountHost (if connectionHost)
  fetchPage(ctx, PageRequest): Promise<PageResult>;         // required: full / incremental / range pages; may return `pending`
  fetchRecord?(ctx, dataset, externalId);                   // optional: individual detail
  fetchDocument?(ctx, { dataset, externalId });             // optional: original bytes (+ provider checksum)
  discoverDatasets?(ctx): Promise<DatasetDescriptor[]>;     // optional: account-dependent datasets
  health?(ctx);                                             // optional
  refreshCredentials?(ctx);                                 // optional: token refresh via a purpose:"auth" endpoint
  revoke?(ctx);                                             // optional: provider-side revocation on disconnect
  oauth?: { authorizationUrl({state, redirectUri, codeChallenge, host}); exchangeCode({code, redirectUri, codeVerifier, http, host}) };
}
```

`ctx = { connection: { id, tenantId, externalAccountId, host }, credentials, http, local?, signal? }`.

## Declared versus implemented

`manifest.capabilities` declares `oauth`, `fetchRecord`, `documents`, `health`, `revoke` and `discoverDatasets`. `registerAdapter` **refuses** the adapter in three cases:

- a capability is declared but its method is missing;
- a method is implemented but not declared;
- a dataset sets `documents: true` without `fetchDocument`.

Test B05 covers this. The Explorer shows "declared / implemented" per capability. Per-dataset `incremental` is a declaration; `enqueueRun` refuses incremental runs for datasets that do not declare it.

| Capability | Contract member |
|---|---|
| 1. Establish connection | `oauth.*` (OAuth2 + PKCE, optional connection host) or `auth.credentialFields` + `validate` |
| 2. Validate credentials and identity | `validate` returns `externalAccountId`, `grantedPermissions`, `accountHost` |
| 3. Permissions and capabilities | `auth.requiredPermissions`, `auth.forbiddenPermissions` (connection refused if granted), `capabilities` |
| 4. Discover datasets | static `datasets`, plus `discoverDatasets()` per connection. Discovered descriptors are validated and may not shadow static keys. |
| 5. Paginated records | `fetchPage` (`cursor`, or `pending` for asynchronous sources) |
| 6. Record detail | `fetchRecord` |
| 7. Incremental changes | `fetchPage` with `mode: "incremental"` and `since` = previous `syncToken`, where the dataset declares it |
| 8. Documents | `fetchDocument` → exact bytes plus optional `checksum`, verified before storage |
| 9. Health | `health`, or `validate` (re-checks account identity and host) |
| 10. Disconnect / revoke | `revoke`; the core always destroys stored credentials and fences running collections |

## Network: endpoint rules (finding 2)

Nothing outside `manifest.endpoints` is reachable, including GETs on an approved host.

```ts
interface EndpointRule {
  host: string;                 // exact hostname, or "{connection}" = this connection's validated host
  method: "GET" | "HEAD" | "POST";
  path: string;                 // template: "/v2/orders/{id}/invoice.pdf"; {param} = one segment of [A-Za-z0-9._~-], no "%"
  query?: string[];             // allowed parameter NAMES; anything else is refused (none when omitted)
  purpose?: "read" | "auth" | "document";
  assertReadOnly?: (body) => void;  // required for POST reads; use persistedQueries() for GraphQL
  maxBytes?: number;            // per-rule response cap (≤ 25 MB)
}
```

The guard (`lib/research/http.ts`) applies these checks:

- `https:` only, port 443, no userinfo, no IP-literal hosts;
- exact host or the connection host, then method, then the path template, then query parameter names;
- POST only with `purpose: "auth"` (and a request marked `purpose: "auth"`), or with `assertReadOnly`;
- a GET carrying a body is refused;
- redirects are not followed;
- production DNS is pinned and private address ranges are refused.

Registration refuses wildcard hosts, relative paths and POST rules without either guard. B02 covers this. One example is a provider endpoint that mutates on GET: undeclared, so it is never reached.

**GraphQL.** `persistedQueries({ Name: "query Name { … }" })` from `lib/research/graphql.ts` accepts only the adapter's own named query documents. It refuses mutations, subscriptions, ad-hoc or altered documents, batched arrays, `extensions` (client persisted-query hashes), a mismatched `operationName`, and non-scalar variables (B07). Keyword filtering is deliberately not used.

## Connection-specific hosts (finding 3)

```ts
connectionHost: { pattern: "{label}.myshopify.com", label: "^[a-z0-9][a-z0-9-]{0,59}$", description: "the shop's myshopify domain" }
```

- The researcher's host is lower-cased and must match the pattern exactly. The label must pass the anchored regex and contain no dots, so `x.evil.com`, IPs and suffix tricks are refused.
- `validate()` must return `accountHost`, and it must equal the requested host. Otherwise the connection is refused (`host_mismatch`).
- The host is stored as `connections.account_host`. It is unique per (tenant, provider). An existing account cannot be re-bound to a different host.
- The connection's HTTP client reaches `{connection}` rules **only** on that host. A token for shop A is never sent to shop B. Health checks re-verify the host.
- SSRF protections still apply: pinned DNS, private ranges refused, port 443 only.

B03 covers this.

## Asynchronous local reads (finding 6, Tally)

- `kind: "local_connector"`, `localTasks: ["tally.read_collection", …]`, `maxPendingMs`.
- The host supplies `ctx.local: LocalConnectorClient { submit({kind, idempotencyKey, payload}) → {taskId}; status(taskId) → {state, result?, error?} }`. Undeclared task kinds are refused before reaching the device (B06).
- `fetchPage` returns `{ records: [], nextCursor: <resume position>, pending: { retryAfterMs, reason } }` while the device works. The engine stores `pending_cursor`, releases the worker, and retries after `retryAfterMs`. It interrupts the run after `maxPendingMs` (`source_pending_timeout`).
- Submit tasks with `idempotencyKey: req.positionKey`, which is stable per run and page position. A worker crash or a lost pending cursor then re-attaches to the same task instead of starting a second device read.
- The production `LocalConnectorClient` for real Bridge devices is **not** in this branch (see [12](12-agent-handoff.md)).

## Records and pages

```ts
interface SourceRecordInput { objectType; externalId: string; payload: JsonValue; completeness: "partial"|"summary"|"detail"|"document";
  state?: "present"|"deleted"|"cancelled"; sourceCreatedAt?; sourceUpdatedAt?; sourceVersion?; provenance? }
interface PageResult { records; nextCursor: JsonValue|null; pending?; page?: {number,totalPages}; expectedTotal?; hasMore?; truncated?; apiVersion?; syncToken? }
```

Report only what the provider states. Leave `expectedTotal` unset when the provider does not give a total. Parse JSON with `parseLossless`. For binary content use `res.bytes`, never `res.text`.

## Documents (finding 4)

`fetchDocument` returns `{ filename, mediaType, bytes: Uint8Array, checksum?: { algorithm: "sha256"|"md5", value } }`. The core then:

- checks 1 ≤ size ≤ 25 MB, with the transport capped per rule;
- recomputes the provider checksum and refuses a mismatch;
- requires `%PDF-` for `application/pdf`;
- stores the exact bytes with their sha256, deduplicated per connection;
- serves downloads byte-identical, as an attachment with a sandbox CSP (B04).

## Errors

`AuthorizationRequired`, `RateLimited(retryAfterMs)`, `TransientProviderError`, `InvalidProviderResponse`. `MutationBlocked` comes from the guards.

## Versioning policy

- Additive optional fields: same version.
- Removing or renaming a member, or changing semantics: bump to `"2"`, add a shim in `registry.ts`, and list migrated adapters here.
- Each connection stores `adapter_version`, and each version stores `api_version`.
