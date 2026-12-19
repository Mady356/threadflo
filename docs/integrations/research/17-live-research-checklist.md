# 17 Proposed live research environment and authorization checklist

**Status: proposal. Live research is NOT ready.** Credential isolation ([15](15-credential-isolation.md)) is a precondition, not an approval. Every item below needs its named owner's sign-off, recorded with a reference, before `research:admin live-authorize` is run.

## Proposed environment

| Component | Proposal |
|---|---|
| Research database | Dedicated PostgreSQL 17 instance in the same region as the team (Singapore), separate from Supabase projects. Private network only; TLS required; no public listener. Encrypted storage and backups; backups retained no longer than the tenant retention dates allow. |
| Database logins | Owner held by two named operators (break-glass, MFA). `research_web` and `research_collector` with distinct passwords from the secret store. `check-isolation` run and recorded after every change. |
| Worker host | One dedicated host or container outside the Vercel deployment. Holds the only copy of the private keys (secret store, not environment files on disk). No inbound access. Egress allow-listed to the approved providers' hosts and the database only. |
| Web tier | An internal deployment of `/internal/research` (not a Vercel preview, not production until the production hold is lifted) with `RESEARCH_WEB_DATABASE_URL` and the public key only. Preview and PR builds carry **no** research variables. |
| Request logs | Query strings dropped for the OAuth callback path. |
| Monitoring | Alerts on: `credential_isolation` errors, `credentials_destroyed` with `revoke: failed`, `fixture_only` refusals, operation or run failure rates, and any `live_authorization_*` audit event. |

## Authorization checklist

### A. Environment approval (security owner)
- [ ] Research database provisioned per the table; network policy reviewed.
- [ ] Available research migrations 001–003, 005 and 006 applied by the owner from the operator host (not from CI or a laptop session shared with other work).
- [ ] `check-isolation` passes; output attached.
- [ ] Worker host hardened; egress allow-list lists only the providers in scope.
- [ ] Key pair generated on the worker host; offline backup location and custodians recorded; rotation date set.
- [ ] `npm run test:research:ci` on the reviewed commit, including the 45 shared checks and focused worker/security suites (attach local and hosted results separately).

### B. Grant procedure (research lead + security owner)
- [ ] Named researchers created with `research:admin add-researcher`, each mapped to a Threadflo account with MFA.
- [ ] Grants issued per tenant with the minimum scopes, a reason, `granted-by`, and an **expiry date**. No standing `sensitive` or `delete` scope.
- [ ] Grant reviews scheduled (at least monthly); revocation tested once (`research:admin revoke`, B12 behaviour observed).
- [ ] Export grants explicitly approved as permission to view raw original documents, including personal/financial content; raw originals currently require read + export and do not additionally require sensitive. Review a document-specific/sensitive database policy before broad access; masked report exports do not sanitize originals.
- [ ] Mitigation for [15, risk 1](15-credential-isolation.md#remaining-risks-not-closed-by-this-work) (web-tier impersonation) accepted in writing or implemented.

### C. Provider-specific security review (per provider, reviewer other than the adapter author)
- [ ] Adapter reviewed against [11](11-adapter-template.md): read-only scopes, `forbiddenPermissions`, declared endpoints only, no write task kinds.
- [ ] Provider's credential type confirmed read-only, or the exception documented and accepted.
- [ ] Revocation path tested against the provider's sandbox, or documented as unsupported.
- [ ] Provider terms of service and rate limits reviewed for research use.
- [ ] Provider id added to `RESEARCH_LIVE_PROVIDERS` only after this section is signed.

### D. Merchant consent (business owner)
- [ ] Written consent from the merchant naming: the providers, the data categories, the purpose (research only, no operational use), retention date, and how to withdraw.
- [ ] Research tenant created with `research:admin add-tenant` carrying the consent reference and `retention_until`.
- [ ] The merchant connects the account themselves (or watches it happen); the connection's `granted_permissions` are recorded and match the review.
- [ ] Withdrawal procedure tested: disconnect → revocation → purge (`research.purge`).

### E. Opening the gate (security owner, after A–D)
- [ ] `research:admin live-authorize "<approval reference>"` run by the owner.
- [ ] Worker configured with `RESEARCH_LIVE_MODE=authorized`, the same `RESEARCH_LIVE_AUTHORIZATION_REF`, and `RESEARCH_LIVE_PROVIDERS=<reviewed ids>`.
- [ ] First connection observed end to end; audit log reviewed.
- [ ] Closing procedure documented: `research:admin live-withdraw` plus removal of the worker variables stops new and queued provider work (B16).


## Integration-candidate security review

[22 OAuth security hardening](22-oauth-security-hardening.md) records authenticated account selection, reauthorization account/epoch binding, per-operation lease and disconnect fences, bounded durable retries, pending grant expiry and rotation, and the exact remaining exposures. Before live approval, independently resolve or explicitly approve each of: web-tier researcher impersonation for database reads and collector delegation; callback query strings in infrastructure logs; abandoned/failed grants and refresh/disconnect token cleanup; provider grant rotation across workers/tenants; original-document privileges; and dedicated worker secret custody. A single fixture worker is not evidence of safe concurrent live token rotation.

- [ ] Review source-evidence origin privileges: `research_app` retains grant-scoped evidence/checkpoint INSERT capabilities for the existing foundation/upload workflow. A compromised web login can add fabricated evidence as an impersonated granted researcher even though it cannot decrypt stored credentials. Enforce collector-only native provider evidence creation, preserving explicitly authorized user uploads, before treating evidence as independently attested. See [doc 22](22-oauth-security-hardening.md).
