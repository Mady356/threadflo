# 15 Credential isolation: worker-only access (implemented)

**Status:** implemented in revision 3 (migration `003_credential_isolation.sql`), verified by B10–B18 and A22/A24. This closes the gap B10 documented in revision 2. It does **not** make live research ready: see [17](17-live-research-checklist.md).

**Shared hardening follow-up:** migrations 005/006 and additive contract-v1 extensions are described in [18](18-shared-contract-changes.md), [19](19-foundation-hardening.md) and [22](22-oauth-security-hardening.md). The original reviewed adapters remain unchanged. The historical revision-3 evidence below is retained; the newer suites add account selection, per-request fences, deferred retries and observation context.

## The guarantee

The web process can **seal** credentials but can never **open** them, and it has no database privilege that would let it obtain an envelope. A fully compromised web process (code execution, its environment and its database login) cannot decrypt any stored merchant credential, and cannot make the worker decrypt one for a researcher who lacks the grant.

## Design

```
 Browser ──POST credentials──▶ Web (research_web login, public key only)
                                │ seal(rs2, bound to op id/tenant/provider/requester) → connection_ops
                                │ never calls a provider with stored credentials
                                ▼
                     research.connection_ops  (queued)
                                ▲
 Worker (research_collector login, private keys) ── claim_op (lease) ── op_secret(op, lease) ──▶ open ──▶ provider
                                │ seal(rs2, bound to connection id/tenant/provider/account) → connections.credential_ciphertext
```

### 1. Envelopes (`lib/research/sealing.ts`)

- `rs2.<keyId>.<ephemeral X25519 SPKI>.<iv>.<AES-256-GCM ciphertext||tag>`.
- Key agreement: ephemeral X25519 with the worker's public key, then HKDF-SHA256 (salt = ephemeral SPKI ‖ recipient SPKI, fixed info string). A fresh ephemeral key and IV per envelope.
- Associated data binds every envelope to `[purpose, tenant, subject, provider, party, keyId]`:

| Envelope | subject | party |
|---|---|---|
| stored connection credentials | connection id | provider account id |
| submitted credentials / OAuth code (an operation's input) | operation id | requesting researcher |
| PKCE verifier + redirect URI + host | OAuth state hash | researcher |

  Copying an envelope to another connection, tenant, account, operation or OAuth state fails authentication (B11). Unknown versions, unknown key ids and tampering fail closed with a message that never contains the envelope.
- Node's built-in `crypto` only; no new dependency.
- Legacy `v1:` symmetric envelopes are **destroyed** by migration 003, never converted: affected connections move to `authorization_required` with the reason "credentials must be re-authorized after the credential isolation upgrade".

### 2. Database roles (migration 003)

| Login | Member of | Can | Cannot |
|---|---|---|---|
| `research_web` | `research_app` | read research data under RLS; request operations; consume OAuth state; call `disconnect_connection` | read `credential_ciphertext`, `connection_ops.sealed_input` or `oauth_states.verifier_ciphertext`; execute `run_secret`, `op_secret`, `claim_op`, `claim_run`, `finish_op`, `complete_revoke`; write any credential column or connection status; insert a non-upload connection or a revoke operation; lease, re-attribute or advance an import; `SET ROLE` to worker, collector or owner; `GRANT`, `CREATE ROLE`, `ALTER ROLE`, `SET SESSION AUTHORIZATION` |
| `research_collector` | `research_worker` (inherits `research_app`) | claim leased runs and operations; receive envelopes **only** through `run_secret(run, lease)` and `op_secret(op, lease)`; write connections it establishes | read `credential_ciphertext` directly (no column privilege even for the worker) |
| owner (admin) | — | migrations, `research:admin`, rotation | is never given to the web or worker processes |

Neither login is created with a password; passwords are set out of band (see [16](16-credential-operations-runbook.md)).

The lease-bound secret functions re-check, at execution time and in the same statement:
- the caller holds the current lease of that run or operation;
- `research.actor()` is the original requester, and the requester's grant still includes the required scope (`import`, or `manage` for connect/OAuth). Revocation is exempt from the scope check: it only removes access;
- the operation has not expired (interactive operations: 15 minutes; revocation: 30 days);
- the connection belongs to the operation's tenant and provider;
- the connection is `active` (or, for revocation only, `disconnected` with `revoke_state = 'pending'` in the same credential epoch).

### 3. Durable worker operations (`lib/research/operations.ts`)

All provider calls that use credentials run in the worker: `connect` (API key/token/basic validation), `oauth_connect` (code exchange and validation), `health`, `discover`, `fetch_document`, `refresh`, `revoke`. Imports already ran in the worker.

- The web tier inserts an operation and waits up to 20 s; after that the API answers `202 {operation, status: "queued"}` and `GET ?op=operation&id=…` returns the result.
- Claim, lease, recovery and completion follow the import pattern: `claim_op` (SKIP LOCKED, lease, recovers expired leases, fails expired or exhausted operations without running them), `finish_op` fenced on the lease token. Transient provider errors are retried with backoff.
- Repeated health/discover/refresh/document requests join the live operation (`(tenant, idempotency_key)` unique while queued or running).
- `sealed_input` is destroyed when an operation finishes, fails or is cancelled.
- Results and errors contain only the worker's own messages, identity summaries and ids.

### 4. Newly submitted credentials and OAuth

- **API key / token / basic:** the route hands the submitted fields to `requestConnect`, which seals them immediately with the public key. Plaintext exists only in that request's memory; it is not stored, logged or returned.
- **OAuth:** `beginOAuth` seals the PKCE verifier to the worker. The callback (which must land on the web tier) consumes the single-use state and seals the authorization code. The **worker** exchanges the code and validates the identity, so provider access and refresh tokens never enter the web process.
- Connection envelopes are sealed by the worker after the connection row exists, so they can be bound to the connection id.

### 5. Disconnect and revocation

`disconnect_connection(conn)` is one transaction in the web request:
1. `status = 'disconnected'`, credential epoch incremented, `revoke_state = 'pending'`;
2. queued imports cancelled, running imports flagged for cancellation;
3. queued operations cancelled and their sealed input destroyed;
4. a `revoke` operation queued.

Effects:
- Collection stops at once. A running import is checked **before every provider call** (status, cancellation and credential epoch), not only at commit, so the credentials held in worker memory are not used again (A24: zero provider requests after disconnect).
- In-flight operations cannot store results: discovery, health, document storage and refresh all write only `where status = 'active' and credential_epoch = <loaded epoch>` (B14).
- The envelope is kept only so the worker can attempt provider-side revocation; `op_secret` releases it for nothing else. `complete_revoke` then destroys it and records `revoked`, `not_supported` or `failed` (after 5 attempts; `failed` means the envelope is destroyed and the provider should be checked manually).
- A trigger refuses any update that moves a disconnected connection out of `disconnected` unless it is a new authorization (higher epoch) and revocation is not pending. This applies to every role, including the owner (B14). Reconnecting while revocation is pending is refused with `revocation_pending`.

### 6. Keys, rotation and recovery

See [16](16-credential-operations-runbook.md). In short:
- `research:admin keygen` writes the private key to a 0600 file and prints only the public key and key id.
- The worker loads `RESEARCH_CREDENTIAL_PRIVATE_KEYS` (current key first, retained keys after) and refuses to start if `RESEARCH_CREDENTIAL_PUBLIC_KEY` does not match its current key.
- `research:admin rekey` re-seals every envelope not under the current key, compare-and-swap per row, reporting counts and key ids only (B15).
- Only key ids are ever logged.

### 7. Fail-closed checks (`lib/research/db.ts`)

The web pool (`researchPool`, used by every research route) refuses to serve when:
- the process holds `RESEARCH_CREDENTIAL_PRIVATE_KEYS`, `RESEARCH_CREDENTIAL_KEY`, `RESEARCH_DATABASE_URL` (owner) or `RESEARCH_WORKER_DATABASE_URL`;
- `RESEARCH_WEB_DATABASE_URL` or `RESEARCH_CREDENTIAL_PUBLIC_KEY` is missing;
- its login is a superuser, `BYPASSRLS`, `CREATEROLE`, owns the schema, holds any admin option, is a member of `research_worker`, or is not a member of `research_app`.

The worker refuses to start unless its login is a member of `research_worker` and is not a superuser, owner, `BYPASSRLS` or `CREATEROLE`, and its private keys parse.

### 8. Fixture-only gate (`lib/research/gate.ts`)

Real provider access is off unless **all** of these hold, checked on the server (no UI control):
- `RESEARCH_LIVE_MODE=authorized` and `RESEARCH_LIVE_AUTHORIZATION_REF` set;
- the provider id is listed in `RESEARCH_LIVE_PROVIDERS`;
- the same reference is recorded in the research store (`research:admin live-authorize`), checked by the worker at execution time;
- the process is not a preview, pull-request or CI build (`VERCEL_ENV=preview`, `VERCEL_GIT_PULL_REQUEST_ID`, `CI`).

Synthetic adapters always pass the gate (they run against fixture transports). Non-synthetic adapters are refused at request time (web) and again at execution time (worker). The real HTTPS transport (`pinnedHttpsTransport`) refuses **every** request while the gate is closed, so even a mislabelled adapter cannot reach the network. Withdrawing the approval fails already-queued work at the worker (B16).

## Evidence

| Test | Shows |
|---|---|
| B10 | Web login: envelope columns, secret/claim/finish/revoke functions, credential writes, planted connections, revoke ops, run leasing and re-attribution, `SET ROLE`/`GRANT`/`CREATE ROLE`/`ALTER ROLE`/`SET SESSION AUTHORIZATION` all refused. Worker role has no direct envelope access. Misconfigured web login or environment refused; `researchPool()` refuses inside this private-key-holding test process. Public key alone (or a self-generated key) opens nothing, including what it sealed. |
| B11 | Envelope moved between connections → run `failed` (`credential_unreadable`), zero provider requests; T2 envelope will not open as T1; cross-tenant operation refused by RLS and, when forced into the table, by `op_secret`; copied operation input refused. |
| B12 | Revoked grant → queued operation fails `access_denied` before any provider contact; expired grant → queued import fails; expired operation never runs (attempt 0). |
| B13 | Duplicate requests join one operation; a crashed claim is recovered after lease expiry and completes once; the stale lease cannot finish it; finished operations hold no sealed input. |
| B14 | Disconnect during an in-flight refresh: new tokens discarded; status revival refused (owner included); reconnect refused while revocation pending; revocation destroys the envelope; a fresh OAuth re-establishes; queued work cancelled. |
| B15 | Rotation re-seals all envelopes, is idempotent, keeps pre-rotation operations working via the retained key, works after retiring the old key; output, logs and audit contain no secrets or key material. |
| B16 | Gate refuses non-synthetic providers, all real egress, preview/PR/CI builds, unlisted providers and unrecorded approvals; withdrawal fails queued work. |
| B17 | Operation results, overviews, provider list, audit, JSON/CSV exports and all captured logs contain no token, key, auth code, envelope or private-key fragment. |
| B18 | Reviewed legacy contract consumers, kit, registry and original adapters remain byte-identical to `d5d44629`; optional v1 declarations are verified by the focused suites and existing worker-backed acceptance. |
| A22, A24 | Ciphertext unreadable by the web role; mid-run disconnect fences before the next provider call and revocation follows in the worker. |

Live check on `npm run research:dev` (separate web and worker processes, real `research_web`/`research_collector` logins, upgraded revision-2 database): legacy connections showed the re-authorization reason; API-key connect round trip 0.8 s through the worker; bad key rejected (401); health ok; OAuth callback completed by the worker; 120/120 orders collected; disconnect returned `revoke: pending`, the worker revoked within a second ([screenshot](evidence/screenshots/10-disconnect-revoked-worker.jpg)); further imports and health refused (409). Worker log lines contain operation ids and outcomes only.

## Remaining risks (not closed by this work)

1. **Researcher impersonation by a compromised web tier.** The web process authenticates users and sets `research.actor`. A compromised web process can act as any researcher: read their data, queue collection and operations within their grants. It still cannot decrypt credentials, widen grants or act outside existing grants. Closing this needs signed actor assertions verified in the database or worker (e.g. short-lived tokens from the identity provider). Recommended before broad researcher access.
2. **Worker host compromise** exposes every credential the worker can lease, i.e. any connection with an authorized requester. Mitigate with a dedicated host, a secret store, no inbound access, and egress restricted to approved provider hosts.
3. **OAuth authorization code in request logs.** The callback URL carries the single-use code, and Next.js/hosting request logs record query strings (observed in local dev). The code is useless without the PKCE verifier (sealed to the worker) and the client secret, and it is consumed within seconds, but logs should still drop query strings for the callback path in the live environment.
4. **Submitted API keys pass through web memory** for the duration of one request (unavoidable without client-side sealing). They are not stored, logged or returned. Client-side sealing in the browser is a possible later step.
5. **Revocation failure** after 5 attempts destroys the envelope and records `failed`; provider-side tokens may remain valid until they expire. The audit row `credentials_destroyed` with `revoke: failed` must trigger manual revocation.
6. **Refreshed tokens discarded after a disconnect race** are not separately revoked at the provider; they remain valid until expiry. The original credentials are revoked.
7. **Research CI now has a dedicated workflow.** `.github/workflows/research-integration.yml` installs disposable PostgreSQL and Chromium and exercises registered-provider coverage, shared/adversarial suites, separate-worker Explorer workflows, typecheck/lint and operational regressions. PRs targeting stacked branches are included. Hosted run status must be attached for the reviewed commit; a local pass is not a hosted CI result.
8. **The research database itself** is not provisioned anywhere hosted; no hosted migration was applied. Its network policy, backups and key custody are part of [17](17-live-research-checklist.md).
