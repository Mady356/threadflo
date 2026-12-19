# 13 — Live-access handoff

Connect refuses every non-synthetic provider. This note is the minimum that a later, separately approved merchant collection would have to put in place. It does not authorize that collection.

## What stays closed

- `assertProviderPermitted` throws `Connect live provider access is disabled` when the integration environment is `connect` and the adapter is not synthetic. An admitted session ticket does not change that. See `docs/architecture/protected-merchant-onboarding/`.
- A Connect process with `RESEARCH_LIVE_MODE=authorized` throws before it uses a database. `CONNECT_SYNTHETIC=1` does not override that.
- `RESEARCH_LIVE_PROVIDERS` is not consulted for Connect. Adding a provider name there does not open the gate.
- Fixture and simulator execution can store `evidenceOrigin: fixture_transport`. That stamp is not merchant evidence and it is not a live session.
- No merchant account, provider credential, hosted migration, or paid collector host is part of this handoff.
- Continuous scheduling describes when a due synthetic run may be admitted. It does not purchase or run permanent hosted infrastructure.

## What a later approval would have to name

Each of these is absent until the owner approves that specific collection. Turning one of them on without the others is not a live-access design.

1. Exact account. The approval names the tenant, the provider, and `external_account_id`. A provider-wide or blank account is not an approval. Reconnect after revocation needs a newer consent row for that same account. The previous grant does not revive.
2. Provider permissions. The approval lists the scopes the adapter declares. Extra scopes are recorded. Missing required scopes do not become an implicit grant.
3. Consent. One current `merchant_consents` row covers that account, the datasets, the capabilities, the history window, the purpose, the retention date, and the subprocessors. Payload reads use the same row as collection, including a later change to purpose or subprocessors. An older expired consent does not delete data a newer consent still allows.
4. Restricted transport. The worker uses the sealed credential for that connection, the pinned host, and the existing egress proxy. The projection role still has no credential read and no table grant. `evidence_source` takes the business id from the caller and checks it against `tenants.operational_business_id`.
5. Emergency stop. `select research.pilot_emergency_stop()` sets `connect_pilot_gate` to `stopped` and cancels running and paused pilot sessions. Revocation still suppresses unpublished observations, cancels queued runs, and asks running runs to stop. A request already sent cannot be recalled. The page is discarded if consent fails before insert. Setting `RESEARCH_LIVE_MODE` is a separate research hold and does not open or close the Connect pilot gate.
6. Bounded on-demand session. A live collection is one approved account, one dataset window, and one operator-started session with an end time. A schedule row is not that session. There is no always-on hosted collector in this design.

The owner actions that still block any of the above are the Zoho secret cleanup, the open product decisions D-01, D-02 and D-10, and Agent 2's acknowledgement of contract 1.2, including `privacy_purge`.
