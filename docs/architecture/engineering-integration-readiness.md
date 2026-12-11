# Phase 4 integration readiness

The engineering implementation revision is `a88c5fb7379eab08cf25570454c8f442d2b94ae7`. The review branch is `codex/engineering-integration-candidate`. The accompanying evidence commit adds the findings and this report.

## Source reconciliation

GitHub independently confirmed the release branch at `621489132bd0aa7e1841e19a71ccb6779d9ecf2c`, draft PR #67 at `40756015ddc98e7cd3b223fe9aaa0ee5fc44b84a`, and draft PR #68 at `642e050a543328a8252ba02b2592d2efb80a43db`. The release agent confirmed the release branch as authoritative and reported no later runtime changes pending in this pass. The pilot checks passed on the pinned release revision. [Pilot CI](https://github.com/Mady356/threadflo/actions/runs/47506081401) · [PR #67](https://github.com/Mady356/threadflo/pull/67) · [PR #68](https://github.com/Mady356/threadflo/pull/68)

The integration starts from the release revision and applies selected engineering files and test changes from the drafts. A source comparison confirms byte identity for the entire Accounting/Zoho runtime, Bridge cloud and desktop sources, the migration directory, the approved manifest and the operational rehearsal script. The integrated test suites retain both the pilot's latest Tally identity gate and Phase 4's recovery conformance cases. In particular, the pilot's single completion call remains authoritative. If the database response is lost after commit, the history row stays durable. If the completion never commits, financial lease recovery holds the event for reconciliation, and a remote document ID may be missing from the event. No automatic provider replay follows either case.

The integration carries forward the continuous engineering context and benchmark evidence, the shared Sales and Production authorization facts, the recovery conformance fixtures and the read-only Control Room endpoint.

## Authorization review

The earlier shared loader could follow an arbitrarily long sequence of capped pages and mix permission rows from two database snapshots, including same-count updates. The integrated loader uses at most one branch statement and one grant statement, a four-second client read deadline and a limit of 1,000 rows per fact set. Supabase requires the response length to match the exact count. Local PostgreSQL requests one sentinel row beyond the limit. Oversized, clipped, inconsistent and failed results return 503 before caller data reads. Broad Sales reads keep their grant-query bypass. Sales and Production retain their own permission rules and database mutation gates.

The SDK fixture verifies fail-closed responses and no follow-up page. PostgreSQL fixture sessions exercise an uncommitted permission change, then confirm the committed same-cardinality revocation denies access on a subsequent request. Branch and grant results remain separate statements. The grant query independently joins and filters by business, and its returned actor and business are checked against branch facts. This scope does not lock permission records until a later mutation. Representative managed PostgREST cost and an authenticated browser switch on the integrated build remain unmeasured. An oversized legitimate workspace now fails closed.

## Control Room query review

The operator-only API makes five read requests. It uses an active issue count, a 20-row signal preview, one heartbeat timestamp, a failure-event count and one workflow-event request with a 500-row limit. The same time window and four-second request deadline apply to the windowed sources. The workflow request selects event ID, name, business and timestamp for internal calculation. It transfers no event metadata, operation identifiers or raw payload. Business values remain out of the response. A clipped response or a count above 500 withholds rates, and a sufficient complete sample can report a true zero. Live worker execution and provider reachability remain explicitly unavailable.

The SQL probe used the canonical disposable PostgreSQL schema, 120,000 generated event rows, 8,000 signals, 20,000 support issues, 80 worker timestamps and ten warm observations per query. The 7-day workflow read matched 70 outcomes and measured about 6 ms p95. The 90-day read matched 900 outcomes, measured about 26 ms p95 and used sequential scans. Its API rates are withheld. The 90-day integration failure count also used a sequential scan and measured about 23 ms p95. These are SQL execution times on synthetic data. Exact counts can scan beyond the response limit. Managed gateway latency, real data distribution and repeated operator reads still need evidence before high-frequency use. [Probe source](../../scripts/performance/control-room-query-probe.mts) · [Raw measurements](threadflo-control-room-query-probe.json)

## Migration and verification evidence

Migration `20261205014020` appears once in the directory and once in the manifest at step 18. Its SHA-256 is `61b0f964bcc357cb59ada1741b54c7c79664b91f3a5560ebe0b51a3ec69c54ad`. The unchanged 18-file manifest SHA-256 is `eb255fdf9f6b1b1ca60deac4bdd3b0836600c9ff907844d3cfc0d2db44a7b2e5`.

| Evidence | Independent result |
|---|---|
| Fresh migration rehearsal | Supabase PostgreSQL 17.6, ordinary `postgres` migration login, 209 files and 209 ledger entries. The Accounting routines exposed execution to the service role and denied client roles. |
| Synthetic predecessor rehearsal | Upgraded from 104 to 122 entries across all 18 pending files. Faults after files 8 and 18 rolled back to the original ledger and all 306 table witnesses. Two PostgreSQL sessions raced an Accounting completion and only the winning history committed. |
| Authorization and operations | SDK and PostgreSQL branch role/tenant tests, same-cardinality permission revocation and fail-closed limits. Connected Sales and Production financial and stock restrictions passed on the full chain. |
| Accounting, Zoho, Bridge and invoice | Atomic outcome/history rollback and claim fencing, all four confirmed Zoho document IDs, lost responses, and no automatic financial replay. All 70 Bridge cases passed, including partial delivery and the assigned-device Tally company/GUID gate. Independent PostgreSQL Bridge claim sessions and the invoice checkpoint/fencing fixtures passed. |
| Control Room and engineering | Operator authorization, absence of private payloads, evidence coverage, query budget and source freshness covered by the Control Room, Living Map and engineering context checks. |

The release agent reported an isolated Windows Bridge 0.5.1 relay exercise covering the Tally identity check, ledger reads, wrong-company refusal and resume of the same paused jobs. That is release-team evidence. Full live voucher and Windows upgrade acceptance remain open.

## Recommendation

Recommend the integrated engineering candidate for code review against the pinned pilot revision. Integration approval depends on exact-head GitHub Actions results and confirmation that the target still matches the recorded pilot. The reduced dashboard query budget is suitable for occasional operator reads based on this fixture. Use managed evidence before approving regular refreshes or a Control Room frontend.

Release authorization and production readiness remain separate decisions. Managed staging, backup and restoration, writer pause, Windows signing and physical acceptance, and approved provider reconciliation remain open. No hosted schema or provider activation is part of this candidate.
