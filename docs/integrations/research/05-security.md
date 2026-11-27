# 05 Security and authorization model

## Who can see what

1. **Feature gate.** `/internal/research` and `/api/internal/research` return 404 unless `RESEARCH_EXPLORER_ENABLED=1`.
2. **Authentication.** The normal Threadflo session (`getCurrentUser`) supplies a user id. Local development can use a cookie identity only when all of these hold: `NODE_ENV≠production`, Supabase is unconfigured, `RESEARCH_DEV_IDENTITY=1`, and the research database is loopback.
3. **Research identity.** `research.researcher_for(user_id)` must return an enabled researcher. Being the founder, an owner or an operator grants nothing by itself.
4. **Per-tenant grant.** A row in `grants`. Scopes:

| Scope | Allows |
|---|---|
| `read` | masked views, profiles, comparisons |
| `import` | collections, uploads, provider document retrieval |
| `manage` | connect, disconnect, OAuth, audit trail |
| `sensitive` | unmasked payloads (audited) |
| `export` | redacted report exports, original document download |
| `delete` | purge |

   Grants carry `granted_by`, `reason`, optional `expires_at` and `revoked_at`. Tenants carry `consent_reference` and `consent_recorded_at`, so no tenant exists without recorded merchant consent.
5. **Database enforcement.** Every query runs in a transaction with `SET LOCAL ROLE research_app` (or `research_worker`) and `research.actor` set. RLS policies call `research.can(tenant_id, scope)`. The service layer adds friendlier errors but is not the boundary. A manipulated id returns zero rows (403), and inserts into another tenant violate RLS (A19, A20).

Grants are administered only with `npm run research:admin -- grant|revoke` against the research database. That operation is audited. There is no UI for granting.

## Credentials

- Encrypted with AES-256-GCM (`RESEARCH_CREDENTIAL_KEY`, 32 random bytes in base64). This key is separate from `ZOHO_TOKEN_ENCRYPTION_KEY`.
- `research_app` has column privileges that exclude `credential_ciphertext`, so `SELECT *` on connections fails. Decryption input comes only from `research.connection_secret()`, which `research_worker` can execute and which requires an active connection plus the `import` scope.
- Credentials are never returned in API responses, exports or audit details, and never logged. A22 checks overview, providers, audit and export payloads and every captured log line for credential markers.
- Disconnecting revokes at the provider where supported, sets `credential_ciphertext = null`, cancels queued runs and fences running ones. A token refresh racing a disconnect cannot re-store credentials.
- OAuth uses PKCE S256. The state is single-use, expires after 10 minutes, is bound to the researcher, tenant and provider, and only its hash is stored.

## Provider mutation boundary (enforced in code)

Since the review revision, every request must match a declared **endpoint rule**: host, method, path template and query parameter names. GETs on an approved host are not trusted by default (B02). POST needs an `auth` purpose or a body assertion; GraphQL uses persisted-query allowlists (B07). Connection-specific hosts are pattern-validated and bound to the provider-confirmed account (B03). Local connector task kinds are allowlisted (B06). Write-capable grants such as `read_write` or `write_*` are refused when the provider reports them (B07, B08).


`createGuardedHttp` is the only network path adapters receive (see [02](02-adapter-contract.md)). Business-data writes are impossible through it: only GET and HEAD go through, plus POST to declared auth endpoints or to declared read-POST endpoints with a body assertion. A23 checks POST, PUT and DELETE, foreign hosts, `http:`, cloud metadata IPs, userinfo, odd ports, GraphQL mutations, and a rogue adapter whose run fails with `mutation_blocked` before anything reaches the provider. The contract kit also rejects adapter source that imports another HTTP client or calls `fetch`.

**Providers without read-only credentials.** The ledger simulator, for example, has `readOnlyCredentials: "no"`. Its keys can write, so the GET-only allowlist is the only guard. The Explorer flags the extra permissions. Before any live access to such a provider, an agent must keep the adapter to GET (or declared read-POST) endpoints and document the provider's scope limits in the manifest.

## SSRF and resource bounds

- Exact host allowlist per adapter; IP-literal hosts are refused; DNS answers in private, loopback, link-local, CGNAT or multicast ranges are refused. The connection is pinned to the checked address.
- Response ≤ 16 MB; record ≤ 2 MB; page ≤ 1000 records; request timeout 30 s.
- Uploads: ≤ 25 MB; type taken from content sniffing; executables and invalid UTF-8 refused.
- ZIP limits: ≤ 2000 entries, ≤ 64 MB per entry, ≤ 256 MB total, compression ratio ≤ 200, no encryption, no ZIP64, no `..` paths.
- CSV/XLSX limits: ≤ 200k rows and ≤ 512 columns.
- Formulas, macros and external links are never executed. Exported CSV cells starting with `= + - @ \t \r` are prefixed with `'`.
- Documents download only as `application/octet-stream` attachments with `Content-Security-Policy: sandbox`.
- Source text is treated as data. It is rendered as text, never as HTML, and never interpreted as instructions.

## Sensitive data (revised for finding 1)

- **Comparison keys and discrepancy values** are stored raw but **redacted at read time** for researchers without `sensitive`. A key or field is redacted when its path is name-sensitive, adapter-declared (for example storefront `customer`) or a sensitive spreadsheet column, or when its value looks personal (B01).
- **Comparison filters** on a sensitive path, or with a personal-looking value, need `sensitive`, because filtering is a lookup oracle. Stored filter values are redacted in listings for others and in **all exports**.
- **Record search** without `sensitive` matches external ids only. Content search needs `sensitive`. The response says which scope was used, and the audit records it.
- **Profiles**: a path whose values look personal is sensitive even if its name is not (`sensitiveReason: "values"`). Uploaded spreadsheets are profiled per column (`cells[header=…].raw`). Columns whose header names personal data ("Customer Email", "Mobile No.") are sensitive, and their cells are masked in record views.

Masking itself (`lib/research/sensitive.ts`) applies to:

Masking (`lib/research/sensitive.ts`) applies to:

- field names, at any ancestor (email, phone, address, PAN, Aadhaar, GSTIN, account/IFSC/card/UPI, tokens/secrets, names, billing/shipping, DOB, IP, lat/long);
- value patterns (email, phone, PAN, Aadhaar, GSTIN, card);
- each adapter's `sensitivePaths`.

It is on by default in lists, record views, profiles (no common values or min/max for sensitive fields) and exports. Unmasked record views need `sensitive` and write `sensitive_record_viewed`. Comparison keys on sensitive paths are masked in result listings.

## Audit

The following actions are recorded with actor, tenant and target, without payload values:

- connection established, rejected or disconnected;
- import requested, retried, cancelled or finished;
- record viewed, sensitive record viewed, records searched (query length only);
- profile computed, comparison run;
- file ingested, document retrieved or downloaded, report exported;
- purges and retention purges; grant changes.

## Production configuration (not applied by this branch)

```
RESEARCH_EXPLORER_ENABLED=1
RESEARCH_DATABASE_URL=postgresql://research_web@<research-host>/<research-db>   # LOGIN role granted research_app (+ research_worker only if the web process performs connect/disconnect/health)
RESEARCH_CREDENTIAL_KEY=<openssl rand -base64 32>
# worker process:
RESEARCH_DATABASE_URL=postgresql://research_collector@…   # LOGIN role granted research_worker
```

Never point `RESEARCH_DATABASE_URL` at the operational Supabase project; `db.ts` refuses it.

## Credential isolation

The current gap (a `research_worker` holder can decrypt for any researcher with `import`) and the worker-only design required before live research are in [15](15-credential-isolation.md).

## Remaining risks

See [13](13-limitations-and-decisions.md#security-risks).
