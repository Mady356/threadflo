# Protected local trial environment

Question: can the owner's own Mac host the first real-provider trials for disposable test accounts without weakening the existing release, identity and provider gates? Short answer: **all controls except independent deployment attestation and public callback ingress can be met locally at $0**. Those two need an explicit decision, not new spend.

## Layout

| Component | Local form |
| --- | --- |
| Research store | Separate PostgreSQL 17 cluster (`initdb` in `~/threadflo-research-trial`, `listen_addresses='127.0.0.1'`, `scram-sha-256`, no trust auth), migrations 001–015 via `npm run research:admin -- migrate` as owner. Never the fixture `.research-dev` cluster and never Supabase. |
| Logins | Owner (admin only), `research_web` group login for Explorer, broker login, unique release-scoped worker login per build, retention login. Created by the owner as in [first-trial setup](../integration/first-trial-environment.md#immutable-release-and-database-setup). |
| Explorer + broker | `NODE_ENV=production next start` from a clean checkout of the reviewed commit with `RESEARCH_ISOLATED_WEB=1`; broker as a separate process. |
| Collector | Docker container built from the reviewed commit (`docker build`, image digest recorded as `build_digest`), run on demand with `npm run research:worker -- --session`. Container network: an internal Docker network plus an egress proxy that permits only the one provider's approved origins. |
| Secrets | Owner enters provider secrets into macOS Keychain; a launcher reads them and passes them only to the collector container's environment. Explorer never receives them. |
| Callback | Browser-only redirect to `https://research.localhost/api/internal/research/oauth/callback` with a locally trusted certificate (owner installs `mkcert` on approval). The provider never calls this host, so no public ingress is needed. *verify* that each provider console accepts a `localhost` HTTPS redirect (Zoho, Shopify and Razorpay test apps generally do). |
| Backups | `pg_dump -Fc` daily during the trial, encrypted with `age` or an encrypted APFS disk image, 7-day retention, restore rehearsed to a blank cluster with egress disabled. |
| Retention / revocation | Existing `research:retention` login and `live-withdraw`; provider-console revoke per [owner checklist](owner-checklist.md). Stopping the container removes all egress. |

## Gap analysis

| Gate | Local result |
| --- | --- |
| Isolated research DB, separate identities | Met. |
| Worker-only provider credentials | Met by Keychain → collector container only. |
| Account-specific authorization | Met (migration 015 and trial rules). |
| Provider network restriction | Met if the egress proxy is built; not yet built. |
| Persistent evidence, checkpoints, retention, revocation, backup/restore | Met with the procedures above. |
| Secure HTTPS callback | Met for browser-redirect OAuth if providers accept the localhost redirect; otherwise needs a hosted ingress. |
| **Independent deployment attestation** | **Not met.** The existing rule requires a trusted control plane, separate from the application identities, to attest the running digest and inject the release login. Locally the owner is both deployer and operator, so the attestation is owner-asserted. |
| Hosted OAuth log canary | Not applicable as written; the local equivalent is checking the container, proxy and Next logs with `oauth-log-canary.mjs`. |

## Decision needed

1. **Local, reduced attestation (recommended for disposable test accounts only)**: record in the Brain that for named disposable test accounts the owner may act as the trusted deployer, recording the Docker image digest and source commit in `research.trial_deployments`. Real merchant research would still require hosted attestation. Cost $0.
2. **Hosted**: keep the attestation rule as is and provision the minimal hosted layout (~$37–49/month). Required before any real merchant in any case.

No code change is needed for either choice; the database already binds approvals to the recorded deployment login and digest.
