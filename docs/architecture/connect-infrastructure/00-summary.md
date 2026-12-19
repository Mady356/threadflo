# Connect infrastructure

Agent 1 foundation on audit commit `97dbef19` (PR #54), which sits on consolidated source `b38dd7b2` (PR #53). Branch `feature/connect-infrastructure`. The Threadflo Brain was not reachable; the audit's repository restatement was used.

Connect is a second deployment of the existing research engine. This change does not add a queue, a second adapter framework, or a canonical business model. Agent 2 still owns entities, identity resolution, authority and reconciliation.

## What landed

- Contract 1.2, recorded and not frozen: technical dataset capabilities, evidence envelopes, file submissions, a webhook receipt type with no webhook runtime. Migration `019` replaces the 1.1 checks.
- Research migrations `018` and `019`: merchant consent, standing sync schedules, evidence outbox, projection role, tenant purge, consent purge, and privacy tombstones.
- Consent checked before a connection is stored, before a provider call, and again before a page is persisted. A response that arrives after revocation is discarded with the page transaction.
- Scheduler call in the existing worker. Incremental work is ordered ahead of backfills. One live run per dataset is unchanged.
- Connect local compose on port 56433, live mode disabled, synthetic only. The database service was started, migrated to schema 19, marked `connect`, checked, and removed. The collector image was not built, so that container was not started. The ordinary worker script is what collected.
- Operational token format v2 (`v2:<kid>:…`) opt-in. v1 ciphertext still decrypts. Nothing is rewritten.
- Route inventory for all 270 `app/api` handlers, from call paths rather than the word "auth".

## What did not land

- No hosted migration, production deploy, paid host, live provider, or merchant account.
- No operational canonical tables. No normalizers. No authority policy.
- No webhook platform. Polling remains the pilot mechanism.
- Zoho test-credential cleanup is still an owner action. The release gate stays closed.
- The throwaway Connect cluster rehearsed backup and restore. A pre-purge dump brings the tenant back until the tombstone file is imported and reapplied.
- Invoice and OCR routes that read documents or call a paid reader now require an operational actor before that work. Register and the two visual fixture routes are documented public exceptions. The inventory has no remaining route with no actor check.

Live access remains disabled. `RESEARCH_LIVE_MODE=authorized` is refused when the process is Connect.
