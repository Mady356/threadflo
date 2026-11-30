# First-trial acceptance

Reviewed implementation `1fda54840e9c95e55616bc717b47d3fc1a26392f` on [draft PR #50](https://github.com/Mady356/threadflo/pull/50). Foundation `411aa00c90cb546bbbbdb8b51e8b4a66a4af1acb` on [PR #45](https://github.com/Mady356/threadflo/pull/45). Results use local fixtures, PostgreSQL 17, macOS and Chromium unless identified as blocked.

`npm run test:research:ci` passed 29 of 29 suites on the implementation commit, including typechecking, lint, all seven provider families, eight Zoho regions, operational accounting, Zoho, Bridge, Sales and Production, and the standard Explorer with a separate worker. The Explorer passed first and repeated collection, native evidence, profiles, changed versions, observations, interruption and recovery, document byte integrity, comparison and disconnect. It recorded zero page exceptions and external browser requests. The detached research stack returned 18 operational-shell 503s from the workspace bootstrap and item naming endpoints. [Exact acceptance record](../evidence/first-trial-results.json)

The disposable operational chain applied 192 migrations on the candidate and 193 on the private #43/#44 compatibility stack. Both passed T01–T21. The rollback rehearsal removed only the Bridge research scope and retained the ordinary operational relationships. The local log checker accepted clean exports and refused an encoded synthetic marker.

The authority checks I01–I07 used separate web, collector, identity ticket broker and verifier database logins. The test rejected a changed request, nonce replay, expired proof, wrong target, unauthorized account and origin, changed deployment, stale worker lease, changed credential epoch and expired consent. It included concurrent proof redemption and resumed an explicitly parked run under a fresh lease. The two-stage Zoho test used provider-shaped in-process fixtures and the standard worker. A second disposable database applied the real operational migration chain and exercised the production queue interface with the real independent authority. It verified byte digest, repeated submit, withdrawal and unchanged operational rows. The original T01–T21 queue suite retains its injected authority for isolated behavior checks.

During initial debugging, a missing simulator transport allowed three synthetic OAuth token requests to reach Zoho with fixture values. The attempts returned no usable tokens and made no dataset request. The corrected implementation blocks real HTTPS outside production and tests the worker with a typed in-process transport. Completed acceptance ran with provider egress closed. The hosted OAuth log canary remains a separate gate.

## S01–S25

| ID | Result | Evidence and acceptance scope |
| --- | --- | --- |
| S01 | PASS | Direct SQL with the web login could neither select its asserted researcher nor forge a broker ticket. The same login activated an independently verified fixture session. |
| S02 | PASS | ES256 Supabase-style JWKS fixture refused a changed signature, foreign issuer and foreign audience. |
| S03 | PASS | Expired identity, disabled researcher, expired ticket and revoked grant were refused. |
| S04 | PASS | Verified identity could not read a foreign tenant or be rebound to a different researcher by the web caller. |
| S05 | PASS | A committed ticket could not be reused, its identity did not leak to a later pooled transaction, and a foreign dataset/connection intent was refused. Rollback may permit bounded reuse before expiry. |
| S06 | PASS | Real web SQL could create a queued request and was denied a provider record or a pre-completed provider run. |
| S07 | PASS | Direct web writes of a fabricated provider version and observation were refused. |
| S08 | PASS | Direct checkpoint insert and manipulation of the run and dataset completion state were refused. |
| S09 | PASS | Provider-origin upload attempt was refused. Authenticated file ingestion retained the file origin. |
| S10 | PASS | Direct payload and provenance reads were denied. The scoped masked SQL projection preserved an allowed identifier. |
| S11 | PASS | Direct original content was denied. A foreign tenant got no rows from the original function. |
| S12 | PASS | A real app role with read and export could get neither raw native data nor original bytes without sensitive scope. |
| S13 | PASS | Authorized raw and original functions emitted auditable events with no payload excerpt. Hosted database log delivery remains unverified. |
| S14 | PASS | Two real collector database sessions raced for a renewal and got one reservation. The other saw busy. |
| S15 | PASS | Two synthetic connections with the same opaque grant were fenced across tenants. Provider aliases that cannot be identified still require live semantics review. |
| S16 | PASS | Disconnect and stale lease fenced credential writes and new reservation. An ambiguous remote issuance remained recorded as uncertain. OAuth O13–O14 exercise follow-up requests in fixtures. |
| S17 | PASS | A failed revocation produced an explicit local state for manual reconciliation. O15 exercised fixture provider revoke after grant removal. |
| S18 | PASS | OAuth O01–O08 and the registered provider suites rejected false account scope, stale reauthorization and untrusted callback account fields. |
| S19 | PASS | OAuth O03, O07 and provider callback cases rejected replay, expired choices, duplicate fields and invalid provider signatures. |
| S20 | PASS | Foundation A22/B17 and OAuth O18 checked supported application outputs and logs. OAuth code-free redirects and development request suppression were reviewed. Hosted proxy/ingress redaction and operational log retention are BLOCKED pending an approved target and canary. |
| S21 | PASS | Fixture mode and the production-only HTTPS transport close provider egress. The completed Explorer run used separate standard processes and recorded no external browser traffic. |
| S22 | PASS | Expired and revoked tenant consent denied read and import authorization in PostgreSQL. Collection and operation paths use that authorization before egress. |
| S23 | PASS | Foundation B16 refused a reference set only in the environment and missing tenant approval. The test revoked the tenant approval while a run was queued. The worker rejected it with zero pages. |
| S24 | PASS | Ordinary Explorer with the separate worker exercised all seven families, including first and repeated collection, source revisions, checkpoint interruption/recovery, profiles, originals, comparison and disconnect. The contract suites exercised all eight Zoho regions. |
| S25 | PASS | Foundation A30, request/transport tests and disposable operational Sales, Production, Bridge, Zoho and accounting regressions checked research-only separation. |

## T01–T25

| ID | Result | Evidence and acceptance scope |
| --- | --- | --- |
| T01 | PASS | A valid fixture authority for another operational business could not use the grant. Direct actor and business fields were rejected. |
| T02 | PASS | Another paired device could neither claim nor use the authorized target. Device bearer signature and expiration were exercised. |
| T03 | PASS | A different company GUID and changed stored company mapping were refused. |
| T04 | PASS | A second ERP connection on the same business and device was refused. |
| T05 | PASS | Expired proof, changed canonical body and missing independent authority were refused. The shipped route is closed when the isolated, approved verifier is absent. |
| T06 | PASS | Revoking the DB grant stopped retrieval. Removing current researcher authority blocked dispatch or completion after an earlier successful step. |
| T07 | PASS | XML submitted through worker task or target fields was rejected before queueing. The device prepare response contained no XML. |
| T08 | PASS | Voucher posting, an unsupported dataset and an oversized MasterID window were refused. Native fixture requests used Export. |
| T09 | PASS | URL, host, port and company overrides were refused by the API. Native tests rejected DNS, public and link-local destinations and a changed saved company. |
| T10 | PASS | A bounded read required a valid proof, matching grant and one-shot dispatch. The stored byte digest and retrieved result matched. |
| T11 | PASS | Concurrent duplicate queue submissions returned one job. Exact repeated upload acknowledged the prior result. Different bytes could not overwrite it. |
| T12 | PASS | An expired lease could not complete. |
| T13 | PASS | A superseded claim could not replace the new claim's persisted result. |
| T14 | PASS | Simulated device process loss and interrupted upload recovered through a new lease. Operational native restart fixtures also passed. The Windows device restart remains part of the trial. |
| T15 | PASS | A separately recreated worker/Bridge client could continue a pending job and request its finished result. |
| T16 | PASS | A queued offline-device read was recoverable. A Tally-unavailable failure deferred with backoff and then recovered. |
| T17 | PASS | A company-change result stored no XML. The native loopback HTTP test changed company after Export and discarded the bytes. The existing adapter fixtures verified incomplete scans and preserved earlier evidence. |
| T18 | PASS | Malformed, unrelated dataset, out-of-window and oversized XML were rejected before raw storage. |
| T19 | PASS | The separate cleanup login invoked the real CLI and deleted expired and revoked raw rows with no device or worker process required. Retrieval had already refused expired rows. Missing or stale cleanup heartbeat blocked the queue. |
| T20 | PASS | Disconnect/current-binding loss, unpairing and an old device epoch stopped completion or retrieval. |
| T21 | PASS | Operational posting, printing, financial, sales, purchase and inventory rows were unchanged in the disposable fixture. Actual Tally books and stock will be compared in the authorized trial. |
| T22 | PASS locally | The private #43/#44 stack preserved the exact #44 native journal and desktop source. It passed 28 Rust tests, 5 desktop unit tests, full desktop renderer fixtures including printing and Zoho views, deferred-refund database and browser tests, 65 Bridge regression groups, ordinary Zoho ERP tests and the operational regression pipeline. The refund browser test passed after precompiling its local routes to avoid a Next.js fast reload during navigation. The candidate baseline passed 23 macOS native tests and a debug build. Scope is simulated desktop, device and accounting behavior. |
| T23 | BLOCKED | The exact candidate Windows workflow failed at runner startup with zero executed steps. Windows x64/MSVC, Electron native smoke, NSIS packaging, install/start, spooler and real Tally remain unverified. Upload was disabled. [Windows workflow](https://github.com/Mady356/threadflo/actions/runs/46110706914). |
| T24 | PASS locally. Hosted verification BLOCKED. | I01–I07 exercised the implemented independent database verifier, scoped policy, standard worker and real operational queue with simulated providers. The ordinary Explorer exercised all seven provider families. A hosted IdP, protected deployment credentials, isolated ingress and an enrolled Windows device remain unverified. |
| T25 | PASS locally. Zoho sandbox BLOCKED. | I05–I06, S14–S17, the 18 OAuth checks and Tally/Zoho fixtures exercised organization identity, regional scope, lease/epoch fencing, serialized refresh reservations and evidence restrictions. Actual provider rotation, remote consent/revocation and sandbox behavior remain unverified. |

## Hosted state and remaining provider blockers

The hosted research job and Windows workflow both failed before a runner started. GitHub cited recent failed payments or an account spending limit. The checks executed zero steps. [Exact hosted research job](https://github.com/Mady356/threadflo/actions/runs/46110662081/job/140873231770) · [Exact Windows setup job](https://github.com/Mady356/threadflo/actions/runs/46110706914/job/140873377349).

| Provider | Remaining external acceptance |
| --- | --- |
| Tally | Exact Windows Tally/installer build, paired sandbox device, real company GUID, print spooler, offline/restart, independent Book/stock reconciliation and scheduled cleanup. |
| Zoho Books | Exact disposable regional organization, separate client, effective OAuth scopes, refresh/rotation and manual revoke, approved request origins, real invoice window, and hosted log redaction. |
| Shopify and Razorpay | Exact sandbox account, app/grant and entitlement review, provider-specific field/mutation checks and webhook/OAuth request verification. |
| Meta Ads | Test business and ad account, app permission and review, usable source coverage and rate limits. |
| Shiprocket and Delhivery | Test-only credentials and exact API/report entitlement, sample completeness, provider identity, and a dedicated live approval design. |

The programme still needs separate owner approval for region, costs, test account and dates. Hosted attestation, hosted Supabase identity/broker acceptance, retention/restore and proxy log evidence remain pending. The application and production release hold are unchanged.

## Proposed Brain checkpoint

> INT-RESEARCH-01–07 first-trial integration checkpoint. Foundation #45 `411aa00c90cb546bbbbdb8b51e8b4a66a4af1acb`. Draft #50 implementation `1fda54840e9c95e55616bc717b47d3fc1a26392f` integrates the reviewed #51 operational transport and the selected #47 fixed date, historical scan, native shape and evidence improvements. Tally proofs are independently issued and redeemed against broker-verified durable intent, current lease and consent, exact company/device/ERP scope, approval and epoch. The first Zoho trial uses identity-only enrollment and separately authorized invoice reauthorization. Seven local provider families and eight Zoho regional variants passed the test pipeline. The private #43/#44 compatibility stack passed local regressions. Hosted CI, Windows, trusted deployed workload identity, real providers and merchant access remain blocked. Seek independent review of #50 and leave production and other PRs in their existing release states.

[Integration manifest](first-trial-manifest.md) · [Executable isolated environment package](first-trial-environment.md).
