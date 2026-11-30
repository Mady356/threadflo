# 10 — Agent handoff

## Stable contracts

- Research contract version remains `1`.
- Connect contract version is `1.1`. File: `01-contracts.md`. Do not add a breaking field without a new section in that file.
- `EvidenceEnvelope` is the downstream handoff. `support: "declared"` is not authority.
- `WebhookReceipt` is a type only.

## Implemented

- Migration `018_connect_foundation.sql` (Agent 1 owns this number). No new operational migration.
- Consent, schedules, outbox, projection role, Connect compose, crypto v2 opt-in, route inventory, file submission metadata.
- Worker calls `enqueueDueSchedules` before draining.

## Configuration

Connect process: `THREADFLO_INTEGRATION_ENVIRONMENT=connect`, `THREADFLO_KEY_SCOPE=connect`, a database whose `store_meta.integration_environment` is `connect`, and a worker key that is not the research key. Live mode must not be `authorized`. Synthetic local: `CONNECT_SYNTHETIC=1` and `RESEARCH_SIMULATORS=1`.

v2 tokens, only when ready to write new ciphertext: `TOKEN_ENCRYPTION_FORMAT=v2`, `TOKEN_ENCRYPTION_KEY_ID`, `TOKEN_ENCRYPTION_KEYS`. Leave unset to keep writing v1.

## Owner actions still required

- Zoho test client and Keychain cleanup (`05-security.md`). Gate stays closed.
- D-01 and D-02 before any real Connect database or VM.
- D-10 before anyone holds `sensitive` or `export` on merchant data.
- Decide what to do with the nine routes that have no actor check, especially OCR and invoice read.
- Provider program approvals (Razorpay, Meta, Delhivery) are unchanged.

## Provider work left

Adapters were not rewritten. The capability catalogue covers the pilot datasets named in the audit and returns an empty list otherwise. Shopify images are still URLs. Delhivery still cannot enumerate shipments. Shiprocket and Meta read-only credentials are still unknown. No sandbox was contacted.

## Agent 2

Use the outbox. Define destination tables and authority. Do not read `credential_ciphertext`. Idempotency key is the outbox dedupe key, not the source version alone. On `tenant_purge`, `deletion` and `revocation`, delete derived personal data in the operational database. Connect will not do that.

Do not take migration number 018. Operational migrations stay on the operational ledger.

## Later agents

Provider validation stays behind G2. The merchant connection screen stays behind design review. Normalizers are Layer 2 and were not started, because their semantics belong with Agent 2's destination contracts.
