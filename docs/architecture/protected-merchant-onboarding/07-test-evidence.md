# Test evidence

Synthetic identities only. `connect_pilot_gate` stays `closed` in migration `021`. The throwaway cluster used below sets it to `owner-enabled` for one fictional enrollment, then `pilot_emergency_stop` returns it to `stopped`. No provider was contacted. `liveVerified` is 0.

Recorded 30 Nov 2026 on `feature/protected-merchant-onboarding`.

## Admission

`npm run test:research:pilot` printed `pilot-admission: ok` after the final admission and stamp checks.

The pure decision matrix refused: closed gate, emergency stop, a different business, a blank account, a missing Shopify scope, `tally.bridge`, a window past the approved history, Shopify orders older than 60 days without `read_all_orders`, expired consent, revoked consent, a different host, a write operation, an empty dataset list, and Shiprocket (`read_only_unproven`). `RESEARCH_LIVE_MODE=authorized` with `RESEARCH_LIVE_PROVIDERS=shopify.research` still returned `gate_closed`.

The same run, on a destroyed local Postgres 17 cluster: the fictional Shopify enrollment was `gate_closed` until that cluster's meta row was updated; `runAdmitted` then returned a ticket; a different account on that ticket was refused; `assertProviderPermitted` still threw `Connect live provider access is disabled` with `RESEARCH_LIVE_MODE=authorized`; `research_app` could not update the enrollment; pause set the session to `paused`; emergency stop then made the next decision `emergency_stop`.

A file enrollment decision was `allow` only for `file.upload`, permission `documents.files`, and host `file:local`.

## Downstream

`deliveryAuthorization` returns `consent_revoked` for a missing stamp, an unparseable stamp, and a stamp older than two minutes. A fresh stamp is `current`. A projection with no stamp is held. A projection whose `confirmAuthorization` returns `consent_revoked` after a fresh read is held.

`npm run test:research:connect-enforcement` printed `connect-enforcement: ok`, including `consentCheckedAt` on a successful `evidence_source` read. That suite already covers a newer consent keeping the account, `evidence_source` raising `consent_revoked`, and backup restore through privacy tombstone import and reapply.

`npm run test:provider-normalizers` passed 11 normalizer checks and 23 acceptance checks. Revocation, privacy purge, and tenant purge remain the synthetic destination checks in that file.

## Regression

`node scripts/ci/research-acceptance.mjs --checks` finished `35/35` at `2026-11-30T23:50:07.197Z`. That includes `pilot-admission`, `oauth-security`, TypeScript, lint, operational accounting, Zoho, Bridge, and operational integration. `npm run test:research:connect` printed `connect-foundation: ok`.

The provider normalizer acceptance and the Connect enforcement suite were run again after the consent-stamp change. The 35/35 commerce suite does not import the projection worker.
