# Connect infrastructure

Agent 1 foundation on audit commit `97dbef19` (PR #54), which sits on consolidated source `b38dd7b2` (PR #53). Branch `feature/connect-infrastructure`. The Threadflo Brain was not reachable; the audit's repository restatement was used.

Connect is a second deployment of the existing research engine. This change does not add a queue, a second adapter framework, or a canonical business model. Agent 2 still owns entities, identity resolution, authority and reconciliation.

## What landed

- Additive contract 1.1: technical dataset capabilities, sync limitations, evidence envelopes, file submissions, a webhook receipt type with no webhook runtime.
- Research migration `018`: merchant consent, standing sync schedules, evidence outbox/inbox acknowledgements, projection role, tenant purge events.
- Consent checked before a connection is stored, before a provider call, and again before a page is persisted. A response that arrives after revocation is discarded with the page transaction.
- Scheduler call in the existing worker. Incremental work is ordered ahead of backfills. One live run per dataset is unchanged.
- Connect local compose on port 56433, live mode disabled, synthetic only.
- Operational token format v2 (`v2:<kid>:…`) opt-in. v1 ciphertext still decrypts. Nothing is rewritten.
- Route inventory for all 270 `app/api` handlers, from call paths rather than the word "auth".

## What did not land

- No hosted migration, production deploy, paid host, live provider, or merchant account.
- No operational canonical tables. No normalizers. No authority policy.
- No webhook platform. Polling remains the pilot mechanism.
- Zoho test-credential cleanup is still an owner action. The release gate stays closed.
- Backup/restore was not executed here. The runbook says how. Nine API routes still have no actor check; they are reported, not rewritten.

Live access remains disabled. `RESEARCH_LIVE_MODE=authorized` is refused when the process is Connect.
