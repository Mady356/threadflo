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

- Sealed to the worker with `rs2` envelopes (ephemeral X25519, HKDF-SHA256, AES-256-GCM), bound to tenant, connection or operation, provider and account. The web tier holds only the public key; only the worker holds private keys. Details: [15](15-credential-isolation.md).
- Neither `research_app` nor `research_worker` can select `credential_ciphertext`, `connection_ops.sealed_input` or `oauth_states.verifier_ciphertext`. Envelopes leave the database only through `run_secret(run, lease)` and `op_secret(op, lease)`, executable by `research_worker` and re-checking the requester's grant, the binding, expiry and connection state.
- Credentials are never returned in API responses, exports or audit details, and never logged. A22 checks overview, providers, audit and export payloads and every captured log line for credential markers.
- Disconnecting stops collection in the same transaction (runs fenced before every provider call, queued work cancelled), then the worker revokes at the provider and destroys the envelope. A refresh or reconnect cannot revive a disconnected connection (B14).
- All provider calls with credentials (connect, OAuth exchange, health, discovery, documents, refresh, revoke) run in the worker as durable operations.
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
# web process (refuses to serve with any worker or owner material):
RESEARCH_EXPLORER_ENABLED=1
RESEARCH_WEB_DATABASE_URL=postgresql://research_web@<research-host>/<research-db>
RESEARCH_CREDENTIAL_PUBLIC_KEY=<from research:admin keygen>
# worker process:
RESEARCH_WORKER_DATABASE_URL=postgresql://research_collector@<research-host>/<research-db>
RESEARCH_CREDENTIAL_PRIVATE_KEYS=<current>[,<retained>]
# admin/operator host only:
RESEARCH_DATABASE_URL=postgresql://<owner>@<research-host>/<research-db>
```

Never point any research URL at the operational Supabase project; `db.ts` refuses it. Migration, rotation and recovery: [16](16-credential-operations-runbook.md).

## Credential isolation and live access

Worker-only credential isolation is implemented ([15](15-credential-isolation.md)). Real provider access stays off behind a server-side fixture-only gate until the separate approvals in [17](17-live-research-checklist.md) are complete.

## Remaining risks

See [13](13-limitations-and-decisions.md#security-risks).
