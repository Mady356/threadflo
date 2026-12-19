# Shared contract changes and migration notes

These are additive contract-v1 extensions and worker hardening on reviewed foundation `dd2622ab`. Existing adapter method names, dataset descriptors, immutable records, permissions, encryption envelopes and API-only collection architecture remain in place. Migration `005_oauth_account_selection.sql` adds the worker-owned OAuth selection lifecycle; apply research migrations only to a dedicated local research database for this candidate. No hosted migration or live authorization is implied.

## Source changes during a scan

Adapters can return `PageResult.sourceChanged = { reason: "bounded explanation" }`. The reason must be a nonempty string of at most 1,000 characters. The collector persists `source_changed_during_scan` with `gap: true` and marks the run `partially_completed`. It keeps the affected run's observations/checkpoints for inspection and preserves the dataset's previous `last_complete_run_id` and sync token. A duplicate record observed with conflicting evidence inside the same run likewise marks a gap.

`hasMore` retains its pagination meaning. The separate integration candidate updates Tally's before/after count, MasterID and AlterID fingerprint mismatch to use `sourceChanged`; provider adapters are not imported into this foundation branch. Provider-owned adapters should use this signal when their consistency checks find a changed source, without claiming a snapshot or deleting earlier evidence.

## Bounded worker waits and deferred retries

Collection calls retry inline only when the wait is at most one second. Longer waits, including a provider's hours-long `RateLimited` response, are written durably to `next_attempt_at` with the current page position and retry attempt in `import_runs.issues`. The fenced `finish_run` function releases the lease. The worker can immediately process another run; no timer or worker lease remains occupied for the provider wait.

The last committed checkpoint and any pending local-connector cursor stay unchanged. Another worker claim resumes the failed position. The retry count survives claims, is bounded by the adapter's `maxRetries` and the run's retry budget, and resets for a new committed page. A manual retry records its own explicit budget reset. Exhausted rate-limit retries interrupt the run and retain earlier complete evidence. Nonfinite/negative delays fail closed. Delays above 24 hours require manual retry after the provider permits access; the collector does not silently retry earlier than such a provider request.

Connection operations already use durable scheduling; they never sleep with an operation lease. OAuth-selection expiry is independent of delayed work: expired selections cannot establish a connection.

## Endpoint-rule matching

The HTTP guard first matches exact host, method and safe path template, then retains only policies declaring every query key in the request. Exactly one policy must remain. Undeclared or repeated query keys, unmatched requests and requests accepted by multiple policies fail before any transport contact. Rules are never unioned; rule order cannot broaden permissions. Providers with redundant or overlapping policies must make their declarations unambiguous.

HTTPS, exact-host/validated-connection-host matching, response caps, redirect refusal and DNS pinning remain enforced. The integration candidate's regional Zoho adapters retain separate enumerated data-centre registrations and provider-confirmed region validation; no general arbitrary-host mechanism is introduced.

## Explicit provider identifier semantics

`AdapterManifest.identifierSemantics` can declare `{ path, kind: "provider_id", pattern }` for an exact source field, including explicit `[]` array positions. Patterns must be anchored and at most 120 characters. Values must pass the declaration and bounded identifier-character validation. Only all-digit validated IDs bypass phone/card/Aadhaar numeric heuristics.

Sensitive field names and `sensitivePaths` always take precedence. Email, PAN, GSTIN, bank-account/card fields and undeclared `_id` fields do not receive blanket exemptions. Unknown providers remain conservatively masked. Records, profiles, comparison filters and comparison output use the same declarations. Stored source payloads remain lossless; this changes read-time presentation and profile sensitivity only.

## Worker connector selection and lifecycle

`LocalConnectorResolver` receives the worker-opened credentials and `{ id, tenantId, provider, actor }`; it can resolve asynchronously. The trusted registry requires a registered `local_connector` manifest, an import/manage grant, an authorized tenant/business binding, and an active tenant/provider-scoped connection when a connection exists. The provider-owned Bridge channel still validates device/company and every task. Missing or unauthorized connectors fail closed before collection.

The collector fences every actual HTTP transport request and local submit/status call, including multiple requests inside one adapter page, against the current unexpired lease, requester access, cancellation, connection status and credential epoch. Disconnect between nested requests prevents the next provider contact. Refresh validates the replacement credentials against the existing provider-confirmed account and host, and rejects forbidden scopes before storing.

## OAuth callbacks and organization selection

Callback evidence is typed by protocol: standard, Shopify signed query, or Zoho region hints. Callback fields cannot supply an authoritative organization or account identity. Shopify evidence is checked by the provider-owned signature verifier inside the worker; Zoho location/accounts-host hints must agree with the adapter's declared data centre.

An adapter may enumerate authenticated account choices through `oauth.listAccounts`. The worker stores only provider-returned choices, seals credentials to the selection, and returns opaque choice handles. Selection is researcher/tenant/provider-bound, expiring and consumed once. The worker re-enumerates and explicitly validates the selected identity before creating a permanently scoped connection. Reauthorization can name an existing connection and must preserve or explicitly revalidate its identity. Refer to the OAuth-specific acceptance results for exact security coverage.

## Verification and remaining limits

`node --import tsx scripts/research/collection-hardening-tests.mts` uses disposable PostgreSQL and distinct `research_web` / `research_collector` logins. It covers ambiguous endpoint policies, exact identifier semantics, changed-source preservation, a two-hour durable wait with checkpointed resume, retry exhaustion, invalid delays, actual record/profile/comparison redaction, and disconnect between nested requests. The added eleventh regression covers contradictory duplicates within one page, preserving both observations while refusing to promote the scan as complete.

The fixture-state file currently supports one standard development worker per state file. Multi-process source-state coordination is not a live-provider security mechanism. Provider token rotation across simultaneous workers still requires a reviewed serialization strategy. Worker-host compromise and compromised-web researcher impersonation remain live-access blockers; lease-bound credential release alone does not resolve either exposure.

## Observation-level collection provenance (migration 006)

Payload-identical reports may differ in attribution windows, API version, source version or collection timestamps. `006_observation_provenance.sql` adds that context to each immutable `record_observations` row instead of overwriting a content version or discarding the later evidence. A canonical metadata hash deduplicates exact repeats within a run; distinct metadata for the same version/run creates distinct observations. Metadata remains lossless and is bounded to 128 KiB per observation. Native content version hashes and immutability stay unchanged.

Historical observation rows are explicitly `legacy_unavailable`; the migration does not pretend that the first version's original metadata was captured again on every prior run. New rows use `captured`. Record and version detail responses expose the latest 200 observation contexts with a truncation indicator. Provenance is masked by default, and unmasked access retains the existing sensitive-scope check and audit. Comparisons keep their original content-version pins, and their run markers preserve which complete scan was used; they do not silently substitute a newer context.

`node --import tsx scripts/research/observation-provenance-tests.mts` passes five PostgreSQL-backed checks: changed context with unchanged payload, distinct contexts within one run/exact-repeat deduplication, immutable tenant-scoped observation evidence, masked Explorer history, and comparison version pins after later content changes. Apply migration 006 to the local research store before serving updated detail responses.


## Optional host interruption after a checkpoint

A host can throw the generic `CheckpointInterrupted` error from `onPage`, after the collector has atomically committed records and their checkpoint. The worker marks the run `interrupted`, releases its lease and retains the prior complete evidence pointer. An explicit retry resumes at the next uncommitted position with normal version deduplication. The development worker exposes this through fixture-only controls; it is an interruption signal, not a provider pagination or rate-limit flag. The ninth collection-hardening regression verifies the actual PostgreSQL checkpoint, released lease, preserved complete pointer and deduplicated resume.

Migration filenames 005 and 006 follow the reviewed credential-isolation migration003. Number004 was reserved during coordination for retry/source-change work, which required no schema change; there is no missing hosted migration to apply. Run the research migration loader over the available files in order, against a dedicated local store only.

The exact-path identifier waiver applies only to validated digit strings at provider-declared record-identifier paths; it suppresses ambiguous numeric phone/Aadhaar/card value heuristics there. Sensitive field names, sensitive ancestors and explicitly declared sensitive paths always win. It does not exempt arbitrary `_id` suffixes, personal-profile identifiers, prose, email or tokens.

## Terminal checkpoint integrity

The collector commits a bounded nonempty sync token (at most 4,096 bytes) in worker-updated `import_runs.params.checkpoint_sync_token` with the page, records and checkpoint. A page without a token clears any previous marker. Finalization, including recovery after a terminal checkpoint, reads the saved token. Recovery makes no additional provider call and a complete run advances its high-water mark. Public enqueue accepts no checkpoint-token field, and the web role cannot update existing run parameters. Its inherited permission to insert initial run parameters is part of the compromised-web evidence-origin exposure documented in [22](22-oauth-security-hardening.md); the marker is not a cryptographic collector-origin assertion.

Terminal `hasMore` and remaining-page warnings are validated and persisted before the page's host callback. Interruption between terminal commit and finalization therefore retains the incomplete marker even when the provider reports no expected total. Recovery remains `partially_completed`, preserving the earlier complete scan and high-water mark. The tenth PostgreSQL regression tests both complete and incomplete terminal recovery with zero repeat provider contacts.

## Connect contract 1.2 (recorded, not frozen)

`RESEARCH_CONTRACT_VERSION` stays `"1"`. `CONNECT_CONTRACT_VERSION` is `"1.2"`. Migration `019_connect_enforcement.sql` replaces the 1.1 consent, scheduler, and evidence functions. Apply it only to a dedicated research or Connect database, after `018`. Details: `docs/architecture/connect-infrastructure/01-contracts.md` and `12-agent2-compatibility.md`.

1.1 remains the historical publication in `018`. Fresh databases apply `018` and then `019`. Agent 2's consumer at `2aae4e0d` was written against 1.1 and the fields 1.2 now sends. They have not acknowledged the version string.
