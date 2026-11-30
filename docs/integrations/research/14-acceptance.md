# 14 Acceptance matrix and evidence

Run on 2026-11-27, macOS arm64, Node 22.22.0, PostgreSQL 17.11 (throwaway local clusters). All providers, merchants and data are **synthetic**.

**Revision 3 (worker-only credential isolation):** **45/45 PASS** (A01–A25, A29, A30, B01–B18) on three consecutive runs of the final code on 2026-11-27 (earlier runs during development are not counted), with every web-tier call made through the real `research_web` login and every worker call through `research_collector`. B10 was rewritten (the documented gap is closed) and B11–B18 added; see [the isolation cases](#credential-isolation-cases-revision-3). Operational regressions `test:zoho`, `test:accounting`, `test:bridge` pass; whole-repo `tsc` passes; whole-repo `eslint` reports 0 errors (163 pre-existing warnings, none in research code).

**Revision 2 (review response):** the full suite was re-run after the contract and security revision: **37/37 PASS** (A01–A25, A29, A30 plus adversarial B01–B10), on two consecutive runs. A26–A28 were re-verified as described below.

- Machine-readable results: [`evidence/acceptance-results.json`](evidence/acceptance-results.json), [`evidence/benchmark-results.json`](evidence/benchmark-results.json).
- Explorer screenshots: [`evidence/screenshots/`](evidence/screenshots/).

| # | Case | Result | Evidence | Command |
|---|---|---|---|---|
| A01 | Valid authorized connection | PASS | API-key ledger connection active, `books.write` flagged as broader than needed. OAuth+PKCE storefront connection with account id `9007199254740993` kept exactly. State is single-use. Health ok. Also done through the UI (Connections). | `npm run test:research` |
| A02 | Invalid or expired authorization fails safely | PASS | Bad key rejected and not stored. OAuth state bound to its researcher. Expired access token refreshed automatically. An unfixable 401 sets the run and connection to `authorization_required`; new runs are refused; reauthorizing reuses the connection and resumes the run. | same |
| A03 | Provider/account ids do not collide | PASS | Same storefront account in two tenants gives 2 separate records per id. Same ids in an uploaded dataset leave the 120 orders untouched. | same |
| A04 | Nested data preserved | PASS | Canonical stored payload is byte-identical to the source summary. id > 2^53 kept as exact digits in jsonb; `"2567.50"` scale kept. | same |
| A05 | Unchanged re-import creates no duplicates | PASS | 0 new versions; record and version counts unchanged; 120 observations linked to the new run. | same |
| A06 | Modified records versioned | PASS | Incremental run (since the stored sync token) → version 2 with changed paths `financial_status`, `updated_at`, `+note_attributes[0]`. | same |
| A07 | Return to earlier value keeps history | PASS | A→B→A stored as v1, v2, v3 with hash(v3) = hash(v1). | same |
| A08 | Interrupted collection resumes | PASS | Worker aborted after page 2 with the lease still held; a second worker could not claim it. After lease expiry, recovery resumed: checkpoints 1–5 contiguous, 50/50 distinct, no duplicate records, `lease_expired_recovered` recorded. | same |
| A09 | Concurrent workers safe | PASS | A concurrent claim got nothing. Worker A lost its lease after page 2 and worker B finished. A's next commit was fenced out. 12 contiguous checkpoints, 300 records, 300 versions. Double enqueue returns the live run. | same |
| A10 | Rate limits handled | PASS | 2×429 retried → completed. Persistent 429 → `interrupted` (`rate_limit_exhausted`) with the complete-evidence pointer unchanged; Resume → completed. Also done through the UI ([before](evidence/screenshots/04-run-interrupted-rate-limit.jpg), [after](evidence/screenshots/05-run-resumed-completed.jpg)). | same |
| A11 | Incomplete pagination detected | PASS | Skipped page → `missing_page`; overstated total → `count_mismatch`; repeated cursor → `repeated_cursor`; truncation → `provider_truncated`; early end with has_more → `unexpected_termination`. All `partially_completed`; complete-evidence pointer unchanged. | same |
| A12 | Partial responses do not overwrite richer evidence | PASS | Detail fetch became current. A later changed summary was stored as its own version (tiers summary, detail, summary); current stayed detail. | same |
| A13 | Missing ≠ deleted | PASS | Partial scan left unseen vouchers `present`. A provider tombstone created a `deleted` evidence version and set the record state. | same |
| A14 | Missing/null/empty and uniqueness | PASS | customers.note null 12 / empty 13 / missing 25 of 50 (exact by construction). vouchers.narration 26/26/26 of 130. email distinct 50, uniqueness 1, no common values (sensitive). voucher_number all `digits_leading_zero`. | same |
| A15 | Nested-array denominators | PASS | `line_items[]` denominator = 240 elements. `line_items[].tax_lines` present in 1 element (the detail version), missing 239. Record-level and element-level counts both reported. | same |
| A16 | Unique, ambiguous and unmatched comparisons | PASS | Counts `{1:1 94, 1:n 8, left_only 10, right_only 9, right_missing_key 11}` equal an independent oracle computed from simulator state. The 1:n row has 2 right records. Field-pair stats on 1:1 rows. Also done through the UI ([result](evidence/screenshots/07-comparison-result.jpg)). | same |
| A17 | Comparisons do not modify records | PASS | md5 over all records and versions (1,532 rows) is identical before and after a comparison and a profile. | same |
| A18 | CSV/XLSX/JSON provenance and ids | PASS | CSV: `000123`, quoted comma/newline, padding, `=HYPERLINK(...)` kept as text with a warning, 20-digit integer kept as text, duplicate header kept by position. XLSX: shared, inline and rich strings, formula text with cached value (not evaluated), error cell, macro warning. JSON: `$[i]` ids, 2^53+1, `10.50`, `"007"`, null. Zip bomb, executable and 26 MB uploads rejected. PDF stored `not_extracted`. Duplicate upload deduplicated. HTTP upload, download and export routes exercised in the browser. | same |
| A19 | Unauthorized researchers blocked | PASS | No grant, read-only grant (no unmask, export or import) and expired grant all denied. In the browser, Bob gets 403 on Merchant One for overview, records, export and profile; an unknown account gets 403; `user-nobody` sees the no-grants state. | same + browser |
| A20 | Cross-business blocked (UI, API, DB, documents) | PASS | Cross-tenant comparison, document download, enqueue, disconnect and purge refused. Direct SELECT as `research_app` with Bob's identity returns 0 rows in 8 tables. INSERT violates RLS. Malformed ids get 422. | same + browser |
| A21 | Masking in views and exports | PASS | Lists, details and exports contain no emails, phones or addresses. Unmask needs `sensitive` and is audited. CSV export is formula-safe. | same |
| A22 | Credentials not extractable | PASS | `credential_ciphertext` and `SELECT *` are denied for `research_app`; `run_secret()` is denied for the web login. Secret markers (tokens, keys, `rs2.` envelopes, private-key fragments) absent from overview, providers, audit, export and all captured log lines. Stored values are `rs2` sealed envelopes. Same check on the live API in the browser. | same |
| A23 | Mutation attempts rejected | PASS | Now enforced by explicit endpoint rules (see B02, B07). Blocked: POST/PUT/DELETE, foreign host, `http:`, metadata IP, userinfo, odd port, GraphQL mutation. A rogue adapter's run failed with `mutation_blocked`, and the request never reached the simulator. Simulators saw only GET plus OAuth POSTs. | same |
| A24 | Disconnect stops collection | PASS | Mid-run disconnect returns `revoke: pending`; zero provider requests after it (fence before every provider call); run cancelled with 1 page committed; new runs refused; a forced requeue also cancels. The worker then revoked at the provider and destroyed the envelope. | same |
| A25 | Retention and deletion as documented | PASS | Version UPDATE and DELETE refused (even as owner). Purge needs `delete`; a connection-scoped purge removed 130 records and 132 versions only; audit kept. Retention purge removed an expired tenant. | same |
| A26 | Explorer shows database-backed results | PASS | In-browser session on a local cluster: connections, datasets (counts and coverage), records with versions, profile, comparison, documents and audit all came from the API ([screenshots](evidence/screenshots/)). No hard-coded figures. | `npm run research:dev` + browser |
| A27 | Progress, partial failure, retry and recovery through the UI | PASS | Collections queued from the UI were processed by the background worker. An injected persistent 429 → Interrupted with the reason shown → Clear faults → Resume → Completed (0 new versions, issue history kept). | same |
| A28 | Existing Tally/Zoho/Bridge and operational regressions | PASS | **Local:** `test:zoho`, `test:accounting`, `test:bridge` (TypeScript suite, migrations, bootstrap, shop-import SQL and orchestration) and `test:final-redesign` (Production/Sales SQL regressions) pass. `test:zoho:db` passes against the full migration chain installed in a throwaway loopback database (`scripts/intelligence-local-db.ts`). **CI on PR #45** (`isolated-acceptance` job) passes: full-schema `test:zoho:db`, whole-repo `tsc`, `bridge-desktop` UI and unit tests, and the Zoho Playwright browser suite `test:zoho:e2e` against a credential-free server. CI also re-runs on this revision's commit. | listed |
| A29 | New adapter without core changes | PASS | A courier adapter (offset pagination, basic auth) defined in the test, registered at runtime, passed the contract kit, collected 37/37 and was profiled. Both shipped adapters pass the kit, including the "only ctx.http" source check. | `npm run test:research` |
| A30 | No operational records touched | PASS | The research database's `public` schema holds only `research_migrations`. Static check: research code imports nothing operational except the sign-in boundary (the AES helper import was removed in revision 3). The pool refuses the operational Supabase host and any non-research database. | same |

## Adversarial cases added for the review findings

| # | Finding | Result | Evidence |
|---|---|---|---|
| B01 | 1. Sensitive exposure | PASS | Carol (read/import/export, no `sensitive`) sees masked keys and discrepancy values for nested `customer.email`, for value-detected `contact`, and for the adapter-declared `customer.id`. Filters on sensitive paths or values are refused for her, and filter values are redacted in listings. Content search for an email returns 0 for her and 1 for Alice. Profiles: `contact` is sensitive by values; spreadsheet columns "Customer Email" and "Mobile No." are sensitive by header and masked in record views. JSON and CSV exports carry no personal values, even for Alice. |
| B02 | 2. Endpoint allowlist | PASS | 10 undeclared requests refused on an approved host: a mutating GET (never reached the simulator), an extra query parameter, an unknown path, encoded traversal (`%2F`, `%2e%2e`), a trailing slash, HEAD, and POST without the auth purpose. Wildcard hosts and unguarded POST rules are refused at registration. |
| B03 | 3. Connection hosts | PASS | 8 spoofed or malformed hosts refused (suffix append, nested label, underscore, leading dash, IP, empty, bare domain). Provider-confirmed host must equal the requested host. A connection's client cannot reach another shop's host or use `{connection}` rules without a host. An account cannot be re-bound to another host. Silk-house collected 7/7 of its own orders and none of cotton-co's. |
| B04 | 4. Binary documents | PASS | A PDF containing 0xFF/0x00 bytes was stored and downloaded byte-identical (sha256 matches the source). Provider checksum mismatch, a response over the size limit, and non-PDF content are all rejected. |
| B05 | 5. Declared vs implemented | PASS | Registration refuses declared-but-missing documents and discovery, and refuses an implemented-but-undeclared `fetchRecord`. It also caught the shipped `file.upload` adapter declaring documents it does not fetch (fixed). |
| B06 | 6. Tally async Bridge | PASS | 23/23 ledgers in 3 MasterID windows, with the worker released 9 times while tasks ran; pending polls create no checkpoints. A lost pending cursor re-attached to the same task (idempotent `positionKey`). An undeclared `tally.post_voucher` task was refused before reaching the device. A pending timeout moved the run to `interrupted`. Discovered `custom_godowns` was collected; undeclared and duplicate discovered datasets were refused. |
| B07 | 6. Shopify GraphQL | PASS | The contract kit passes on the shop host. 7 non-declared GraphQL bodies were refused: mutation, appended mutation, batch, `extensions`, wrong `operationName`, altered query, nested variables. The simulator executed 0 mutations. A `write_orders` grant refuses the connection. |
| B08 | 6. Razorpay partner OAuth | PASS | A `read_write` grant was refused and nothing was stored. A `read_only` grant collected 12/12 payments. Refund and capture endpoints are unreachable. Payer email, contact and VPA are masked. |
| B09 | 7. Snapshot and reproducibility | PASS | A `last_complete_run` comparison gave identical counts before and during an import that renamed 12 orders, and recorded the concurrent run. The `current` basis reflects the change afterwards. Old result rows keep version ids whose payloads predate the change (`isCurrent=false`). |
| B10 | 8. Credential isolation | PASS (revision 3; gap closed) | See below. |

## Credential isolation cases (revision 3)

| # | Requirement | Result | Evidence |
|---|---|---|---|
| B10 | Web role cannot access ciphertext, execute secret functions or assume the worker role; fail closed; public key opens nothing | PASS | `research_web`: SELECT on all three envelope columns, `run_secret`/`op_secret`/`claim_op`/`claim_run`/`finish_op`/`complete_revoke`, credential and status writes, planted connections, revoke ops, run lease/re-attribution, `SET ROLE` worker/collector/owner, `GRANT`, `CREATE ROLE`, `ALTER ROLE … BYPASSRLS`, `SET SESSION AUTHORIZATION` all refused. `research_worker` itself has no direct envelope access. `assertLoginRole` refuses worker, owner and superuser logins for the web tier; `assertWebEnvironment` refuses private keys, legacy key, owner/worker URLs and the fixture-testing flag; `researchPool()` refuses to serve inside this key-holding process. With only the public key, neither stored envelopes nor an envelope it sealed itself can be opened. |
| B11 | Cross-connection and cross-tenant substitution fails | PASS | Storefront envelope on the ledger connection → run `failed` `credential_unreadable`, 0 provider requests, health refused; T2 envelope will not open as T1 or under another connection id; cross-tenant op refused by RLS, and by `op_secret` (`access_denied`) when forced; copied op input → `credential_unreadable`. |
| B12 | Stale, revoked or expired grants prevent execution | PASS | Grant revoked after request → op `failed` `access_denied`, 0 provider requests. Grant expired after enqueue → import `failed` "requester is no longer authorized". Expired op → `failed` `expired`, attempt 0. |
| B13 | Worker operations idempotent and recoverable | PASS | Duplicate request joined the live op; crashed claim recovered after lease expiry (attempt 2) and completed once; stale lease cannot finish it; claims never return envelopes; finished ops hold no sealed input. |
| B14 | Disconnect fences active work; refresh cannot restore | PASS | Disconnect during an in-flight refresh: refreshed tokens discarded, connection stayed `disconnected`; status revival refused by trigger even for the owner; reconnect refused while revocation pending; revocation destroyed the envelope; a fresh OAuth re-established the connection (new epoch); queued health cancelled by a second disconnect. A24 shows the fence on a running import. |
| B15 | Rotation without plaintext exposure | PASS | All stored envelopes re-sealed to the new key id; second pass re-sealed 0; an operation sealed before rotation completed via the retained key; after retiring the old key, health and a full collection succeeded; rotation output, logs and audit contain no secret or key material. |
| B16 | Fixture-only gate blocks real provider access | PASS | Non-synthetic adapter refused by default; real HTTPS transport refuses all egress; preview, PR and CI builds refused even when configured; provider allow-list and store-recorded approval both required; fixture-testing mode admits the adapter against fixtures but never opens egress and is ignored in hosted builds; withdrawing approval refuses new requests and fails queued work at the worker. |
| B17 | API responses, logs and exports contain no credential material | PASS | Every operation result, both tenants' overviews, provider list, audit and JSON/CSV exports, and all captured log lines free of tokens, keys, auth codes, envelopes and private-key fragments. |
| B18 | Existing reference adapters remain compatible | PASS | Contract, contract kit, registry and every adapter file byte-identical to `d5d44629` (frozen v1). Storefront, ledger, Shopify-, Razorpay- and Tally-style adapters pass A01–A13, B03–B08 and A29 through the worker path. |

### Adapter compatibility beyond this repository's tests

- **Agent 2 (Tally, Zoho, commit `6eb2794a`):** their `tally.ts`, `zoho.ts`, simulators, host client and `tally-zoho-tests.mts` were copied unchanged into a disposable worktree of revision 3. With only the two harness lines from [12](12-agent-handoff.md#revision-3-credential-isolation-what-changes-for-you), **TZ01–TZ14 pass 14/14**. No adapter change.
- **Agent 3 (Shopify, Razorpay, uncommitted):** `shopify.ts` and `razorpay.ts` import only the contract and guard helpers, none of which changed. No suite exists yet to run.

### Live check (revision 3)

`npm run research:dev` with separate web (`research_web`, public key) and worker (`research_collector`, private key) processes, on the revision-2 development database: migration 003 destroyed the old v1 envelopes and flagged both connections for re-authorization; API-key connect through the worker in 0.8 s; wrong key 401; health ok; OAuth completed by the worker; 120/120 orders; disconnect → `revoke: pending` → `revoked` within a second ([screenshot](evidence/screenshots/10-disconnect-revoked-worker.jpg)); further import and health 409. Worker logs held operation ids and outcomes only. Finding: the Next.js request log records the OAuth callback URL including the single-use code (see [15, risk 3](15-credential-isolation.md#remaining-risks-not-closed-by-this-work)).

Explorer (A26/A27) re-check on the revised build, against the migrated local database:

- a `last_complete_run` comparison over the HTTP API returned `isolation: repeatable read` and sensitivity flags;
- the compared version was fetched through the new `op=version`, with its email masked;
- content search reported `id_and_content` for Alice.

The A26/A27 screenshots from revision 1 still describe the same screens.

## Defects found and fixed during verification

Revision 3 (credential isolation):

9. A queued import whose requester's grant expired was recorded as `cancelled` ("connection is missing") because the run became invisible under the requester. It is now `failed` with "requester is no longer authorized" (B12).
10. The web role could update any `import_runs` column (including `requested_by` and lease fields) and insert runs attributed to another researcher. Now limited to cancel/retry columns plus the file-ingest counter, and a restrictive policy pins `requested_by` to the actor (B10).
11. Provider agents' end-to-end tests would have been refused by the new fixture-only gate (their adapters are `synthetic: false`). Added the test-only `RESEARCH_FIXTURE_TESTING` switch (never opens egress; refused by deployed processes) and the `lib/research/testing.ts` signature shim.

Revision 2 (review response):

7. The production transport decoded responses as UTF-8, which would have corrupted every PDF. It now returns exact bytes (B04).
8. `file.upload` declared a document capability it did not implement. Caught by the new registration check.

Revision 1:

1. The storefront adapter stringified a lossless account id (`[object Object]`), which merged two shops into one connection. Fixed; A01 and A03 assert the exact id.
2. A token refresh racing a disconnect could re-store credentials and flag the disconnected connection `authorization_required`. Refresh now writes only to active connections, and the run is cancelled. Covered by A24.
3. Unsafe integers that happen to round-trip were kept as JS numbers. They are now always `RawNumber`.
4. Profile min/max for integers above 2^53 went through `Number` (shown as `…41112` instead of `…41113`). Now exact.
5. ISO dates matched the phone pattern and were masked. Now excluded.
6. The per-page record lock and update scanned the whole dataset (25k import took 19.5 s). Rewritten to index-friendly `= ANY`, so ingestion is now linear (see below).

## Performance and cost (measured)

Single process, with simulator, worker and profiler sharing one Node heap. Local PostgreSQL 17 with default settings, except `max_wal_size` 96 MB.

| Orders + vouchers | Initial orders import | Unchanged re-import | 1% incremental | Vouchers import (page 100) | Full profile (31 paths) | Comparison | Peak RSS | Research schema |
|---|---|---|---|---|---|---|---|---|
| 1k + 1k | 146 ms (6.8k rec/s) | 103 ms, 0 versions | 12 ms (10 changed) | 133 ms | 59 ms | 63 ms | 135 MB | 5.6 MB |
| 10k + 10k | 1.25 s (8.0k rec/s) | 1.00 s, 0 versions | 45 ms (100) | 1.47 s | 0.79 s | 0.98 s | 273 MB | 48 MB |
| 25k + 25k | 3.17 s (7.9k rec/s) | 3.51 s, 0 versions | 94 ms (250) | 3.70 s | 3.44 s | 4.28 s | 320 MB | 114 MB |

Storage growth for a first import is about 2 KB per order record, including versions, observations and indexes. An unchanged re-import adds about 0.4 KB per record (observation rows). 50k per dataset was **not measured**: the development machine had about 0.9 GB free and PostgreSQL stopped with error 53100. Remaining bottlenecks:

- unchanged re-imports still write one observation row per record per run (by design, for scan provenance);
- profiling cost grows with the number of distinct values per path;
- comparison holds both key indexes in memory (bounded at 250k per side).

No paid service or new runtime dependency was added: `pg` was already installed and moved to dependencies.

## Brain update (INT-RESEARCH-03)

Proposed text, revision 3. The Brain could not be written from this session.

> **INT-RESEARCH-03: research foundation with worker-only credential isolation (branch `codex/integration-research-foundation`, PR #45, not merged).** A separate research PostgreSQL database (schema `research`) holds source-native evidence under RLS keyed to explicit per-tenant research grants: records, immutable versions, scan observations, checkpoints, documents, profiles and comparisons. Adapter contract v1 (`lib/research/contract.ts`) is frozen and unchanged since `d5d44629`; a contract kit verifies adapters. Provider traffic goes only through a guarded read-only HTTP client.
>
> **Credential isolation (revision 3, closes B10):** the web tier holds only an X25519 public key and the `research_web` login (member of `research_app` only). It seals submitted credentials and OAuth codes into `rs2` envelopes (ephemeral X25519, HKDF-SHA256, AES-256-GCM) bound to tenant, connection or operation, provider and account, and queues durable `connection_ops`. Only the worker (`research_collector`, private keys) opens envelopes, received through lease-bound `run_secret`/`op_secret`, which re-check the requester's grant, the binding, expiry and connection state at execution time. Connect, OAuth exchange, health, discovery, documents, refresh and revocation run in the worker. Disconnect fences immediately (before every provider call), keeps the envelope only for revocation, then destroys it; a trigger refuses revival without a new authorization. Key rotation (`research:admin rekey`), keygen, fail-closed start-up checks and a migration runbook are in place. Legacy v1 envelopes are destroyed on upgrade.
>
> **Fixture-only gate:** non-synthetic providers and all real HTTPS egress are refused unless the live mode, approval reference, provider allow-list and a store-recorded approval are all present, in a process that is not a preview, PR or CI build.
>
> Evidence: 45/45 acceptance (A01–A30 subset, B01–B18) on synthetic providers with real separate logins; Agent 2's Tally/Zoho suite 14/14 on revision 3 with unchanged adapters; `test:zoho`, `test:accounting`, `test:bridge`, whole-repo `tsc` and `eslint` (0 errors) pass.
>
> **Not live-ready.** Live research still requires: environment approval, grant procedure, provider-specific security review and written merchant consent ([17](docs/integrations/research/17-live-research-checklist.md)). Open risks: a compromised web tier can impersonate researchers within their grants (cannot decrypt); worker host compromise; OAuth code in request logs; research tests not yet in CI. No hosted migration applied; production hold unchanged. Not done: live providers, a research environment, INT-CORE-003 and all canonical/source-of-truth decisions.
