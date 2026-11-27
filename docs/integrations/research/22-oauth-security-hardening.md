# OAuth account selection and operation security

Implemented in the foundation hardening branch and integration candidate, with dedicated research migration `005_oauth_account_selection.sql`. This migration belongs to the isolated research PostgreSQL store, not the operational Supabase migration chain. No hosted migration or live authorization was performed.

## Account identity

Adapters may implement `oauth.listAccounts(ctx)`. It must return identities obtained from an authenticated provider response. A grant authorizing multiple accounts creates a ten-minute pending selection instead of an active connection. Each presented choice has a worker-generated opaque identifier. The web role may read the requester's choices but cannot create, edit or decrypt them. Provider tokens are sealed to the worker with associated data binding the pending selection, tenant, provider and requester.

`requestOAuthAccountSelection` queues an `oauth_select` operation for a recorded choice. The worker checks the operation lease, current manage grant, requester, tenant, provider, expiry and one-use selection. It obtains a fresh authenticated account list and validates the selected account again before creating a connection. Consuming the selection, destroying its pending envelope and establishing the scoped connection occur in one transaction. A second selection cannot move that connection to another account.

The resulting connection's external account id is permanent. In the separate provider candidate, Zoho's per-data-centre registrations already pin exact accounts and API hosts; a new enumerated-host mechanism was unnecessary. The Zoho provider implementation carries the selected organization id on data requests; its adapter is outside this foundation-only branch. Reauthorization receives an existing connection id, and the sealed OAuth state records its expected account, host and credential epoch. The worker checks these before exchanging a code and again when storing the authorization. An account switch or concurrent disconnect/reconnect requires a fresh authorization flow.

Pending choices expire after ten minutes. The worker erases expired envelopes and completed OAuth verifiers. Expired selections emit `oauth_grant_abandoned` without tokens or payloads. Key rotation also reseals unexpired pending selections.

## Callback evidence

`OAuthCallbackInfo` has explicit standard, Shopify and Zoho variants. Standard callbacks accept code and single-use state only. Zoho's `location` and `accounts-server` values are informational; the accounts host must already occur among the adapter's static HTTPS authentication endpoints. They cannot authorize an organization or choose a host.

Shopify retains the exact raw signed query inside its narrowly typed `signedQuery` field, including additional signed fields. Duplicate parameters are refused. The worker verifies HMAC, shop binding, timestamp and code before exchange. State is independently matched to the stored state hash, requester, tenant, provider and requested shop. The current ninety-second Shopify callback timestamp window is evaluated when the worker executes the operation. A delayed queue may therefore fail closed and require authorization again.

The dedicated callback route sends `Cache-Control: private, no-store` and `Referrer-Policy: no-referrer`, and redirects to an Explorer URL without the code. These response headers do **not** remove the incoming code from Next.js or hosting request logs. Live infrastructure must strip callback query strings from ingress/application logs before accepting real grants. No claim of complete callback-log protection is made.

## Worker operations

Every operation transaction checks the requester's current scope and the current unexpired lease. Each outgoing transport call rechecks that lease, the live gate and the stored connection's status/credential epoch. Local connector calls use the same fence. Stale workers cannot store credentials or make follow-up requests after losing their lease; an in-flight provider request can still finish after disconnect. Refresh results are validated against the existing external account and provider-confirmed host before storage.

Rate limits use durable operation retry scheduling and release the lease immediately. A bounded requested delay is recorded in `next_attempt_at`; the operation's original expiry and retry budget remain in effect. Interactive OAuth operations still expire after fifteen minutes rather than retaining authorization codes for hours. Revocation retains its thirty-day lifetime and five-attempt budget. Collection retries have their own durable checkpoint-preserving mechanism.

`scripts/research/oauth-security-tests.mts` exercises real separate web and collector roles against disposable PostgreSQL. It covers authenticated choices, requester scoping, arbitrary-choice refusal, permanent account collection, reauthorization identity/epoch checks, duplicate/untrusted callback fields, account removal, expiry, copied-envelope authentication, refresh identity, deferred retries, stale leases, disconnect and payload-free audit/results.

## Actor assertions: independently investigated, still a live blocker

The established user identity mechanism verifies Supabase-issued access tokens with `getClaims` in the web process. Research requests then map the external subject to a researcher and set a PostgreSQL `research.actor` session setting. Neither the research database nor the collector independently verifies the user's original identity-provider assertion. The session setting is not a signed identity assertion.

A fully compromised web process, including its database login, can impersonate **any existing researcher**, read evidence allowed by that researcher's grants, queue imports and connection operations within those grants, and exercise original-document access where the impersonated researcher has the necessary scopes. Credential decryption remains confined to a valid collector lease, but collection and evidence disclosure remain possible. Tenant grants cannot be widened through the web role; that limit does not make researcher impersonation acceptable for broad live access.

Adding a web-generated HMAC or a signing key stored beside the compromised web process would not close this exposure. Verifying only queued operations would also leave direct database reads and document access vulnerable. No custom signing system was introduced.

Required mitigation before broader live researcher access: approve and integrate an established identity gateway or database identity layer that independently verifies the existing identity provider's signed assertion, pins issuer and audience, rejects expired/replayed or mismatched subjects, and maps the verified subject to the researcher for **both database authorization and collector delegation**. Delegation must bind the tenant, operation/provider and approved scopes, have a short lifetime, and define how durable queued work is reauthorized after expiration. Issuer keys and configuration must be outside web-controlled trust. Include adversarial compromised-web/raw-SQL tests before claiming closure. Until that is implemented, restrict the environment to a specifically approved, trusted operator group and retain the live gate.

## Remaining credential and document risks

- A compromised collector host can expose every grant it can legitimately lease. Dedicated hosts, restricted ingress/egress, secret custody and key rotation still require security-owner approval.
- Submitted API keys pass through web request memory. Public-key sealing protects persistence, not a compromised web process at submission time.
- Provider-side revocation can fail. Local access stops immediately and envelopes are destroyed after the retry budget; `credentials_destroyed` with `revoke: failed` requires manual provider-side revocation.
- A refreshed token returned during a disconnect race can be discarded locally while remaining valid at the provider. The original stored grant follows the revocation workflow. Provider semantics vary; automatically revoking a replacement grant can uninstall/revoke another active connection. A provider-specific reviewed cleanup policy remains required.
- Failed validation after OAuth exchange and abandoned account choices can leave a provider-side authorization alive. `oauth_grant_abandoned` identifies this exposure without storing the tokens. Review and revoke abandoned grants in the provider console before a live trial.
- Shopify/partner grant rotation can be app/shop-wide across multiple connections or tenants. Cross-worker and cross-tenant serialization is a separate readiness gate; an account-level credential epoch alone does not serialize provider-side token rotation.
- Original bytes may contain personal or financial information. Original download currently requires read access plus the export scope and writes an audit event; it does not additionally require the sensitive scope. Export therefore grants access to raw originals even when sensitive record views are denied. Masked JSON/CSV report exports do not redact original bytes. Before broad live access, review and enforce a document-specific/sensitive policy in database privileges and authorization, as well as the application. The unresolved compromised-web actor exposure also applies.

Live research remains unauthorized. Passing synthetic tests does not grant environment approval, provider sandbox approval, merchant consent or production deployment approval.


## Evidence origin under a compromised web login

The isolated store still grants `research_app` grant-scoped INSERT access to native evidence/version/observation/checkpoint tables and INSERT(params) on import runs, inherited from the upload/research foundation. Immutability prevents rewriting held rows; it does not cryptographically attest that every inserted row came from a collector. A compromised web process can impersonate an already granted researcher and fabricate new evidence within those grants. Worker queue and lease checks protect the supported application workflow and credential release; they are not independent source-origin assertions against arbitrary SQL by that login. The `checkpoint_sync_token` parameter is maintained by worker commits and never accepted by the public enqueue API, but it must not be described as cryptographic worker-origin proof.

Before live evidence is treated as authoritative, independently review database privileges and split provider-collected evidence from permitted user file uploads, then enforce collector-only creation of provider evidence without a web-accessible bypass. Couple that with established identity-provider assertions verified at both the authorization boundary and database/worker execution boundary. This candidate does not invent a custom signing authority or claim this exposure is closed.

Regional research OAuth client secrets (including `ZOHO_RESEARCH_CLIENT_SECRET_IN` and the other registered data centres) are rejected in the web environment. Development startup removes inherited research client IDs/secrets before installing synthetic configuration. The separately named operational Zoho connector is unchanged.

The supported document API requires read/export, while raw native payloads and original document columns remain directly selectable under grant-scoped read RLS by `research_app`. A compromised web process can bypass application-only masking, sensitive/export checks and audit hooks through SQL within those grants. This is included in the live database-permission review; credential isolation does not claim raw-evidence isolation from that login.
