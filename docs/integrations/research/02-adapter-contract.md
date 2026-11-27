# 02 Versioned adapter contract (v1)

Source of truth: [`lib/research/contract.ts`](../../../lib/research/contract.ts). `RESEARCH_CONTRACT_VERSION = "1"`. A breaking change bumps the version, keeps v1 adapters loading until migrated, and is recorded here.

## Interface

```ts
interface ResearchAdapter {
  manifest: AdapterManifest;
  validate(ctx): Promise<AccountIdentity>;                 // required: credentials + external account identity
  fetchPage(ctx, PageRequest): Promise<PageResult>;         // required: full / incremental / range pages
  fetchRecord?(ctx, dataset, externalId);                   // optional: individual detail
  fetchDocument?(ctx, { dataset, externalId });             // optional: original PDF/attachment bytes
  health?(ctx);                                             // optional
  refreshCredentials?(ctx);                                 // optional: token refresh (auth endpoint POST)
  revoke?(ctx);                                             // optional: provider-side revocation on disconnect
  oauth?: { authorizationUrl(...); exchangeCode(...) };     // optional: OAuth2 + PKCE
}
```

The ten required capability areas map like this:

| Capability | Contract member | Optional? |
|---|---|---|
| 1. Establish authorized connection | `oauth.*` (OAuth2) or credential inputs + `validate` (API key/token/basic) | method-specific |
| 2. Validate credentials and account identity | `validate` → `AccountIdentity.externalAccountId` | required |
| 3. Report permissions and capabilities | `validate().grantedPermissions`, `manifest.auth.requiredPermissions`, `manifest.capabilities` | required |
| 4. Discover datasets | `manifest.datasets` (static); `capabilities.discoverDatasets` reserved for providers whose datasets are account-dependent | static required |
| 5. Paginated records | `fetchPage` with `cursor` | required |
| 6. Individual record detail | `fetchRecord` | optional (`capabilities.fetchRecord`) |
| 7. Incremental changes | `fetchPage` with `mode: "incremental"` and `since` = previous `syncToken` | per dataset (`incremental.supported`) |
| 8. Source documents | `fetchDocument` | optional (`capabilities.documents`) |
| 9. Connection health | `health` (falls back to `validate`) | optional |
| 10. Disconnect / revoke | `revoke` (provider side); core always destroys stored credentials | optional (`capabilities.revoke`) |

The contract kit (`runAdapterContract`) checks that declared capabilities match implemented methods. An adapter cannot claim incremental or document support it does not implement.

## Manifest declarations (all required)

| Declaration | Field |
|---|---|
| Datasets and object types | `datasets[].key`, `objectTypes` |
| Authentication method | `auth.method`: `oauth2`, `api_key`, `token`, `basic`, `local_device`, `file_upload` or `none` |
| Required permissions | `auth.requiredPermissions` (minimum read scopes) |
| Read-only credential availability | `auth.readOnlyCredentials`: `yes`, `no` or `unknown` |
| External account identity | returned by `validate` |
| Stable record identity semantics | `datasets[].identity` `{ field, semantics, scope }` |
| Pagination mechanism | `datasets[].pagination` `{ kind: cursor/page/offset/collection/none, maxPageSize ≤ 1000, reportsTotal }` |
| Available historical range | `datasets[].history` |
| Incremental capabilities | `datasets[].incremental` (`supported`, `kind`, how deletions appear) |
| Deletion / cancellation semantics | `datasets[].deletion.semantics`: `tombstone`, `status_field`, `invisible` or `unknown` |
| Snapshot guarantees | `datasets[].consistency`: `snapshot`, `per_page` or `none` |
| Rate-limit and retry requirements | `rateLimit` `{ requestsPerSecond, maxRetries, baseBackoffMs }` |
| Document retrieval | `capabilities.documents`, `datasets[].documents` |
| Network surface | `allowedHosts` (exact), `authEndpoints`, `readPostEndpoints` (with `assertReadOnly`) |
| Sensitive fields | `sensitivePaths` (masked by default, added to the built-in patterns) |
| Known limitations | `limitations[]` |
| Synthetic marker | `synthetic` (fixtures and simulators must say `true`) |

## Records

```ts
interface SourceRecordInput {
  objectType: string; externalId: string;        // externalId must be stable and unique in the dataset for the account
  payload: JsonValue;                            // exact provider object (lossless JSON; never trimmed or mapped)
  completeness: "partial" | "summary" | "detail" | "document";
  state?: "present" | "deleted" | "cancelled";   // ONLY when the provider says so
  sourceCreatedAt?, sourceUpdatedAt?, sourceVersion?: string;
  provenance?: Record<string, JsonValue>;        // e.g. endpoint, parent id, file row
}
```

Pages: `{ records, nextCursor (null = provider says done), page?: {number,totalPages}, expectedTotal?, hasMore?, truncated?, apiVersion?, syncToken? }`. Report what the provider states and nothing else. If the provider does not give a total, leave `expectedTotal` unset; do not fill it with a count of what you received.

## Errors

Throw `AuthorizationRequired` (401/expired), `RateLimited(retryAfterMs)`, `TransientProviderError` (5xx/network), `InvalidProviderResponse` (schema or shape). `MutationBlocked` comes from the guarded client. Parse response bodies with `parseLossless`.

## Guarded HTTP client rules (`lib/research/http.ts`)

- `https:` only, standard port, no userinfo, exact `allowedHosts`, no IP-literal hosts.
- GET/HEAD only. POST is allowed in two cases: `purpose: "auth"` to an `authEndpoints` entry, or to a `readPostEndpoints` entry whose `assertReadOnly(body)` passes. Use the second for GraphQL queries, and reject `mutation` there.
- Production transport resolves DNS, rejects private, loopback, link-local and CGNAT addresses, and pins the connection to the checked address. Redirects are not followed. Responses are capped at 16 MB with a 30 s timeout.
- Only method, host and path are reported to observers. Query strings and headers are never logged.

## Versioning policy

- Additive optional fields: same major version.
- Removing or renaming a member, or changing semantics (for example how `nextCursor` behaves): bump to `"2"`, add a compatibility shim in `registry.ts`, and list migrated adapters here.
- `adapterVersion` (semver) is stored on each connection, and `api_version` on each record version, so evidence can be traced to the adapter that produced it.
