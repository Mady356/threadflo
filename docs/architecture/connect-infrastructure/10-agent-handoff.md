# 10 — Agent handoff

## Stable contracts

- Research contract version remains `1`.
- Connect contract version is `1.2`, recorded in `01-contracts.md` and not frozen. Agent 2's consumer at `2aae4e0d` is still typed `1.1`.
- `EvidenceEnvelope` is the downstream handoff. `support: "declared"` is not authority. `deliveryId` is transport idempotency, not their destination receipt.
- `WebhookReceipt` is a type only.

## Implemented

- Migrations `018_connect_foundation.sql` and `019_connect_enforcement.sql` (Agent 1 owns these numbers). No new operational migration. Do not reuse 018 or 019.
- Consent, schedules, outbox, projection role, Connect compose, crypto v2 opt-in, route inventory, file submission metadata.
- Worker calls `enqueueDueSchedules` before draining.

## Configuration

Connect process: `THREADFLO_INTEGRATION_ENVIRONMENT=connect`, `THREADFLO_KEY_SCOPE=connect`, a database whose `store_meta.integration_environment` is `connect`, and a worker key that is not the research key. Live mode must not be `authorized`. Synthetic local: `CONNECT_SYNTHETIC=1` and `RESEARCH_SIMULATORS=1`.

v2 tokens, only when ready to write new ciphertext: `TOKEN_ENCRYPTION_FORMAT=v2`, `TOKEN_ENCRYPTION_KEY_ID`, `TOKEN_ENCRYPTION_KEYS`. Leave unset to keep writing v1.

## Owner actions still required

- Zoho test client and Keychain cleanup (`05-security.md`). Gate stays closed.
- D-01 and D-02 before any real Connect database or VM.
- D-10 before anyone holds `sensitive` or `export` on merchant data.
- Decide who may hold `sensitive` and `export` (D-10). The nine unclassified routes are closed: invoice and OCR require an operational actor; register and the two visual fixture routes are documented exceptions.
- Provider program approvals (Razorpay, Meta, Delhivery) are unchanged.

## Provider work left

Adapters were not rewritten. The capability catalogue covers the pilot datasets named in the audit and returns an empty list otherwise. Shopify images are still URLs. Delhivery still cannot enumerate shipments. Shiprocket and Meta read-only credentials are still unknown. No sandbox was contacted.

## Agent 2

Use `pending_evidence`, `acknowledge_evidence`, and `evidence_source`. Do not read `credential_ciphertext` and do not take a table grant. Idempotency for transport is `deliveryId`. Idempotency for a business version is your canonical receipt. On `tenant_purge`, `deletion` and `revocation`, delete or quarantine derived personal data in the operational database. `privacy_purge` is the consent-scoped event and is waiting for you to apply it. Connect will not delete operational rows from here.

Read `12-agent2-compatibility.md` before changing the consumer. Do not take migration numbers 018 or 019. Operational migrations stay on the operational ledger.

## Later agents

Provider validation stays behind G2. The merchant connection screen stays behind design review. Normalizers are Layer 2 and were not started, because their semantics belong with Agent 2's destination contracts.
