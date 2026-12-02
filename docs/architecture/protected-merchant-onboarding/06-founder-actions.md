# Founder actions and the one condition that would open a pilot

## Still required before any live merchant

- Clean the exposed Zoho test secret. The release gate stays closed until that is done.
- Decide D-01, D-02, and D-10.
- Agent 2 acknowledges contract 1.2, including `privacy_purge`.
- Shopify: a Partner app needs Shopify's approval before `read_all_orders` can be declared. The default enrollment does not request it.
- Razorpay: a production OAuth client is a separate approval. This tree does not create one.
- Shiprocket: no documented read-only credential. Do not enroll it as read-only.
- Do not purchase a database or start a hosted collector as part of this change.

## What would enable one merchant, and only that merchant

All of the following, for one named business, one provider, and one account. Doing fewer than all of them leaves the decision denied.

1. `integration_environment` is `connect`.
2. `connect_pilot_gate` is set to `owner-enabled` in the Connect database by the owner. It is `closed` in this migration.
3. That enrollment has `owner_enabled` true, stage `active_access`, a non-empty account, datasets, capabilities, and permissions, a history window, purpose, retention date, subprocessors, a transport origin, a session of 60 to 900 seconds, an operator reference, and a connection.
4. The current consent row matches that account, dataset, capability, window, purpose, and subprocessors, and the tenant's operational business id is the consent's business id.
5. The credential is active and not revoked. Shopify permissions include the four read scopes and no write scope. Razorpay permission is `read_only`.
6. The request host equals the stored transport origin. The operation is `read`. The window is inside the consent and, for Shopify orders older than 60 days, `read_all_orders` is present.
7. An operator calls `runAdmitted` for that enrollment. That records the session and returns a ticket. It does not open provider egress. `assertProviderPermitted` still refuses the provider. A later change may pass that ticket into the worker, and only for that account, dataset and host.
8. `pilot_emergency_stop` has not been called since.

`RESEARCH_LIVE_MODE=authorized` does not satisfy any of these. A web request that names extra datasets does not either.
