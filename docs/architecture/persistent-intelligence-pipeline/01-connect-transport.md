# Connect transport

`lib/provider-normalizers/postgres-transport.ts` is the ordinary worker transport. The login role is a member of `connect_projection` and calls three functions:

| Function | Use |
| --- | --- |
| `research.pending_evidence(limit)` | Undelivered, unsuppressed outbox rows. Observations are rechecked with `collection_consent_ok`. |
| `research.evidence_source(observation, business)` | Payload, original hash, integrity, identity scope, parent, purpose, and consent context. |
| `research.acknowledge_evidence(outbox id, receipt)` | `ack`, `replay`, `conflict`, or `missing`. |

There is no table grant and no credential column. A receipt is `canon1:` plus a sha256 hex digest, which fits the 8–200 character receipt rule.

## Checks before a payload is projected

The worker compares the envelope with `evidence_source` on business, observation, payload hash, object type, native id, identity scope, parent key, purpose, and provider account. `payloadIntegrity` must be `original` or `redacted`. An original body must be present. A redacted body is not rehashed, and a merchant destination refuses it.

A blank or foreign business is `tenant_boundary`. The stored receipt is not replayed and the row is not acknowledged. Other-tenant rows are held locally so a head-of-line row cannot block the rest of the scan.

## Fixture collection and Connect enforcement

`assertProviderPermitted` refuses a non-synthetic adapter when the process environment is `connect`. Shopify and Razorpay fixtures are non-synthetic adapters on injected transports, so the acceptance process stays `research` with `RESEARCH_SIMULATORS=1` and a loopback worker URL. The database `research.store_meta.integration_environment` is set to `connect`. That is the switch `pending_evidence` and `evidence_source` enforce. The acceptance does not call `verifyStore`, which would reject the split. `RESEARCH_FIXTURE_TESTING` is not set.

Evidence origin for that harness is `fixture_transport`. It is synthetic. It is not `provider`.
