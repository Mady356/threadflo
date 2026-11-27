# 14 Acceptance matrix and evidence

Run on 2026-11-27, macOS arm64, Node 22.22.0, PostgreSQL 17.11 (throwaway local clusters). All providers, merchants and data are **synthetic**.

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
| A22 | Credentials not extractable | PASS | `credential_ciphertext` and `SELECT *` are denied for `research_app`; `connection_secret()` is denied for the app role. 4 secret markers absent from overview, providers, audit, export and all 21 captured log lines. Ciphertext is AES-GCM. Same check on the live API in the browser. | same |
| A23 | Mutation attempts rejected | PASS | Now enforced by explicit endpoint rules (see B02, B07). Blocked: POST/PUT/DELETE, foreign host, `http:`, metadata IP, userinfo, odd port, GraphQL mutation. A rogue adapter's run failed with `mutation_blocked`, and the request never reached the simulator. Simulators saw only GET plus OAuth POSTs. | same |
| A24 | Disconnect stops collection | PASS | Mid-run disconnect: provider revoke called, ciphertext set to null, run cancelled at its next fence (1 page committed), new runs refused. A forced requeue also cancels. | same |
| A25 | Retention and deletion as documented | PASS | Version UPDATE and DELETE refused (even as owner). Purge needs `delete`; a connection-scoped purge removed 130 records and 132 versions only; audit kept. Retention purge removed an expired tenant. | same |
| A26 | Explorer shows database-backed results | PASS | In-browser session on a local cluster: connections, datasets (counts and coverage), records with versions, profile, comparison, documents and audit all came from the API ([screenshots](evidence/screenshots/)). No hard-coded figures. | `npm run research:dev` + browser |
| A27 | Progress, partial failure, retry and recovery through the UI | PASS | Collections queued from the UI were processed by the background worker. An injected persistent 429 → Interrupted with the reason shown → Clear faults → Resume → Completed (0 new versions, issue history kept). | same |
| A28 | Existing Tally/Zoho/Bridge and operational regressions | PASS | **Local:** `test:zoho`, `test:accounting`, `test:bridge` (TypeScript suite, migrations, bootstrap, shop-import SQL and orchestration) and `test:final-redesign` (Production/Sales SQL regressions) pass. `test:zoho:db` passes against the full migration chain installed in a throwaway loopback database (`scripts/intelligence-local-db.ts`). **CI on PR #45** (`isolated-acceptance` job) passes: full-schema `test:zoho:db`, whole-repo `tsc`, `bridge-desktop` UI and unit tests, and the Zoho Playwright browser suite `test:zoho:e2e` against a credential-free server. CI also re-runs on this revision's commit. | listed |
| A29 | New adapter without core changes | PASS | A courier adapter (offset pagination, basic auth) defined in the test, registered at runtime, passed the contract kit, collected 37/37 and was profiled. Both shipped adapters pass the kit, including the "only ctx.http" source check. | `npm run test:research` |
| A30 | No operational records touched | PASS | The research database's `public` schema holds only `research_migrations`. Static check: research code imports nothing operational except the AES-GCM helper and the sign-in boundary. The pool refuses the operational Supabase host and any non-research database. | same |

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
| B10 | 8. Credential isolation | PASS (gap documented) | `research_app` cannot read ciphertext or call `connection_secret`; under `research_worker`, a read-only researcher is refused. **Confirmed interim gap:** a process holding `research_worker` can decrypt for any researcher with `import`. The worker-only design is in [15](15-credential-isolation.md) and is required before live research. |

Explorer (A26/A27) re-check on the revised build, against the migrated local database:

- a `last_complete_run` comparison over the HTTP API returned `isolation: repeatable read` and sensitivity flags;
- the compared version was fetched through the new `op=version`, with its email masked;
- content search reported `id_and_content` for Alice.

The A26/A27 screenshots from revision 1 still describe the same screens.

## Defects found and fixed during verification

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

Proposed text. The Brain could not be written from this session.

> **INT-RESEARCH-03: research foundation implemented (branch `codex/integration-research-foundation`, PR linked below).** A separate research PostgreSQL database (schema `research`) holds source-native evidence:
> - records keyed by dataset, then connection (tenant, provider, account), then external id;
> - immutable content versions with lossless JSON and completeness tiers;
> - scan observations, checkpoints, documents, profiles and comparisons, all under RLS keyed to explicit per-tenant research grants.
>
> Adapter contract v1 (`lib/research/contract.ts`) with a contract test kit. Provider network access is limited to a guarded read-only HTTP client: GET/HEAD plus declared auth and read-POST endpoints, exact host allowlist, DNS-pinned SSRF guard.
>
> A durable worker does fenced lease plus atomic page/checkpoint commits. It detects missing pages, repeated cursors, truncation, early termination and count mismatches; partial runs never replace the last complete scan. Absence is never treated as deletion; only provider tombstones or status fields are.
>
> Profiling reports record-level and array-element denominators separately for missing/null/empty, plus uniqueness, formats, identifier candidates and schema drift. Comparisons are read-only and classify 1:1, 1:n, n:1, n:m, one-sided and missing-key candidates. They never merge; supplier-scoped designs remain separate.
>
> Internal Explorer at `/internal/research`, behind a feature flag.
>
> Revised before freeze after review: explicit endpoint rules, provider-confirmed connection hosts, byte-exact checksummed documents, dataset discovery with declared-vs-implemented enforcement, asynchronous local-connector reads (`pending`), GraphQL persisted-query guard, forbidden-permission refusal, read-time redaction of comparison keys, values and filters, sensitive-only content search, value- and header-based profile sensitivity, snapshot-isolated and version-pinned comparisons. Worker-only credential access is proposed and required before live research.
>
> Evidence: A01–A30 plus adversarial B01–B10 all PASS on synthetic providers. A28 is complete: Zoho DB and browser suites pass locally and in CI. Throughput about 8k records/s, linear to 25k orders plus 25k vouchers; 50k not measured (disk).
>
> Not done: live providers, a research environment, a production grant process, INT-CORE-003 and all canonical/source-of-truth decisions. Docs: `docs/integrations/research/`.
