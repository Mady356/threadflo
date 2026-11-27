# Merchant onboarding and shared-contract handoff

This is a future authorization checklist, not merchant consent. Genuine adapters are implemented; their real execution remains blocked by foundation `gate.ts` unless server configuration, recorded database authorization, provider allowlist and non-preview context all agree. This work never opens that gate.

## Merchant onboarding

1. Record tenant/business consent, provider accounts, client/company IDs, permitted datasets/date windows, researcher grants, retention and deletion. Separate Shiprocket-mediated courier evidence from a direct Delhivery account. An AWB alone grants no access.
2. Prefer a dedicated restricted Shiprocket API user. Verify enabled modules, pickup restrictions and multi-store/channel scope. Read-only token scope is not independently introspectable; record an explicitly approved broader-token exception. Delhivery's static client/environment token can authorize writes and likewise needs an explicit exception. Missing exception references are refused.

   These references document manual approval; this implementation does not resolve them through a separate approval registry. Provider-account ownership and broader-token approval must be reviewed before enabling the shared live gate.
3. Keep Shiprocket passwords out of web forms, logs, arguments, environment variables and persisted operations. The worker enrollment command receives one JSON login object on stdin, checks worker role/manage grant/live authorization before HTTP, verifies login/company evidence and queues only token/company/exception-reference. Subsequent connection validation runs in the standard worker. Reauthorization is a new transient login; no refresh-token grant is invented.
4. Empty Shiprocket accounts remain an onboarding blocker where token validation cannot independently repeat company proof through a supported read. Empty Delhivery reports can be inspected but cannot validate a token by tracking. No `/me` endpoint, signed login proof or API-user/company equivalence is invented.
5. Have the authorized merchant supply original report/export files. Inspect actual account/client columns and report filters; explicitly supply period, timezone, currency, units and generation timestamp when present. The period is supplied report coverage, not complete merchant history. Exact native file compatibility is unverified until an authorized original is examined.
6. Use Documents → Logistics reports. The original is stored byte-for-byte without raw unclassified row datasets; reviewed mappings generate a derived source artifact. Unknown text/PII and original values stay under existing sensitive-data controls. Raw originals require export permission; unmasked research values require sensitive permission and audit.
7. For Delhivery, use the report's AWB column and verified account/consent reference. The server rechecks the stored original's tenant/hash and derives bounded partitions; generic connect refuses supplied cohort JSON. The standard worker validates permitted token/AWB access and any exposed client/order references. Missing native Client is not presented as API-verified account identity.
8. Collect each selected partition through Connections. Finish/cancel the current run before replacing its cohort. Pending replacements and old run credential epochs are checked transactionally. Retain source row references and compare historical counts to the original report. Do not interpret a partition's completion as global historical completeness.
9. Obtain independent bank, freight invoice and report evidence for reconciliation. Delivery/collection/remittance/bank receipt, quote/charge, wallet funding/expense, aggregator/carrier overlap and RTO/customer return stay separate. No automatic matching, financial posting or saleable stock adoption.
10. Confirm research database/worker host isolation, key custody, backup/retention, callback logging and account-specific permissions under foundation [16](../16-credential-operations-runbook.md) and [17](../17-live-research-checklist.md). No hosted resources or merchant rights were provisioned by this PR.

## Shared changes coordinated for review

The foundation's worker-only credential design is now implemented; it is no longer described as an unfinished proposal. This branch integrates `dd2622ab10237f0591039d7d216effeafe3affe5` and preserves contract v1, registry API and legacy adapters. Shared changes beyond provider files are narrowly recorded for Agent 1/reviewer:

| Change | Purpose / safeguards |
|---|---|
| Standard worker dev fixture registration | Inject logistics `.test` transports in the existing non-production simulator branch; no real transport fallback or alternate worker |
| Provider registry additions | Genuine adapters always registered; synthetic variants retain the existing development/explicit synthetic gate |
| Connect input checks | Shiprocket login/non-token fields rejected before sealing; Delhivery report credentials require a one-use server preparation marker after shared consent/original checks |
| Existing operations/import queue fencing | Account transaction locks and existing credential epochs prevent pending, queued or interrupted runs from silently collecting a replacement cohort; no schema or new queue |
| `ingestFile(..., documentOnly: true)` | Additive original-only mode prevents raw, unclassified report text from being exposed as generic row datasets; default ingestion behavior unchanged |
| Explorer Documents integration / range end | Provider-owned report controls mounted in existing Documents view; date-range requests can send both boundaries; no separate Explorer |
| B18 compatibility check | The original checksum test rejected the documented adapter-index extension point. Only exact new logistics import/register lines are normalized; original gate/entries, contract, kit, registry and legacy source remain byte protected |

Coordination is posted on [foundation PR #45](https://github.com/Mady356/threadflo/pull/45); completion is in [PR #46](https://github.com/Mady356/threadflo/pull/46). Independent reviews reproduced privacy and cohort-race bugs; fixes have focused regressions. Neither coordination nor a sub-review implies Agent 1/owner merge approval.

## Remaining dependencies and threat-model limits

- Live merchant consent, API user/client rights, broader-token exception approval, authoritative account/client proof, retained historical coverage and real billing/report/document samples.
- Shiprocket empty-account validation and archive-detail date context; missing provider document routes; exact report headers/date/number conventions; account-specific enterprise capabilities.
- MCP remains discovery-only. Mixed operational tools, account-specific auth/server URLs, schemas, pagination and read-only isolation require Agent 1/reviewer approval before implementation.
- Report preparation markers protect supported API callers from fabricating a supplied AWB cohort. They are not a cryptographic assertion against a compromised web process or raw SQL producer. As in foundation doc 15, a compromised web process can impersonate existing researchers within grants. Stronger worker-side report re-derivation/signed actor assertions remain a live security review item.
- Multiple report partitions retain separate scoped collection observations; they are not a native complete-history snapshot. An empty or missing scan does not establish deletion.
- Native originals remain unmasked downloads gated by export permission. The system cannot independently certify that a merchant-supplied report is authentic or complete.

No live merchant access, unrestricted MCP, business mutation, hosted migration, deployment or PR merge is authorized by these changes. INT-CORE-003 remains open.
