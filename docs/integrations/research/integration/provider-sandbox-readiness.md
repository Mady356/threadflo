# Provider sandbox readiness

27 November 2026 · Proposal for separately authorized tests. Every test below uses a named disposable account or company, approved sample data, a short date window and the independent research store. The first pass is one provider and one researcher. Each trial requires a provider owner, an environment/security operator and a merchant representative who can authorize and revoke access.

## Gate for the first actual connection

1. Approve the exact reviewed candidate, reviewed adapter and fixed account or company, approved origin, egress allowlist and incident owner. Deploy and test the independent identity broker and confirm the roles and log destinations by inspection. Record code, transport and ingress hashes in a restricted acceptance log.
2. Pass the hosted canary for callback and audit logs. Verify provider and tenant approval expiry, fresh researcher session, short trial grant, appropriate scopes, disconnected state and the emergency stop. Keep originals and sensitive exports withheld on the first ordinary read.
3. Use newly provisioned sandbox credentials in the worker vault. Verify effective authority and provider tenant identity at the remote source, including negative accounts and endpoint tests. Record one read and the corresponding scoped observation and hash. Repeat it and check that unchanged contents create no duplicate version. Test expiry/rotation where applicable and disconnect, then confirm the provider grant outcome. Remove sandbox secrets and purge trial data after their approved retention.
4. Record entitlements, host behavior, quota, availability and discrepancies as observed. Any actual licensing, resulting charges, application submissions or access to real provider accounts require the owner's separate authorization.

## TallyPrime

- **Owner and setup** · Agent 2 and the Windows device owner review draft #51, get a passing Windows x64 MSVC and NSIS build, and use the test-device runbook. Pair only the isolated Windows 11 x64 Bridge and pin the saved operational business, ERP connection and exact Tally company GUID. Use the licensed trial TallyPrime version, local XML Export port and disposable company.
- **Permission and credential** · Grant the authorized researcher only collection scopes. The independent shared authority must bind tenant, actual researcher, approved business, connection, run/action and credential epoch. Provide the short-lived scoped Bridge bearer through the worker vault. Verify exact company around dispatch and reject stale and wrong-device completions.
- **First safe read** · Company info followed by a bounded read from a small known voucher or item set. Match returned native IDs and exact payload digest to the selected local company and confirm no accounting, stock or posting change. Mark reporting availability and scan consistency according to the actual Tally build. A transaction-level snapshot and a native financial report remain outstanding.
- **Blockers and cost** · Windows packaging was blocked by account billing. Provider-origin attestation, independent worker/Bridge delegation, cleanup monitoring and staging pairing remain required. Windows host and Tally licence costs depend on the approved company setup. [Bridge trial and reviewed limits](https://github.com/Mady356/threadflo/pull/51) · [TallyPrime XML integration](https://help.tallysolutions.com/xml-integration/).

## Zoho Books

- **Owner and setup** · Zoho account admin and Agent 2 obtain a test-only organization or entitled Zoho Books Sandbox. The app owner creates a separate server OAuth client in the exact region. Register the fixed HTTPS callback `/api/internal/research/oauth/callback` and use the exact origin configured in `RESEARCH_OAUTH_CALLBACK_URL`. Set regional client ID and worker-only secret, for example `ZOHO_RESEARCH_CLIENT_ID_IN` and `ZOHO_RESEARCH_CLIENT_SECRET_IN`.
- **Permission and credential** · Use S256 and offline consent, only the v3 `ZohoBooks.<reviewed-module>.READ` scopes and matched Accounts/API origins. Check the actual effective scope response, authenticate the choice list, and select only the approved sandbox organization. Do not reuse accounting app credentials or production organization IDs.
- **First safe read** · Verify `GET /organizations` via the normal account-selection flow, then a one-day invoice listing with its matching exact organization and stable IDs. Confirm document/PDF controls only with separately approved scopes. Check quota, accounts/Books/Inventory entitlements and native export availability before wider reads.
- **Blockers and cost** · Sandbox availability is edition dependent. Obtain a vendor quote or confirmation from the admin. Live effective permissions, report export availability and any sandbox origin change still need verification. [Zoho OAuth](https://www.zoho.com/books/api/v3/oauth/) · [Zoho sandbox](https://www.zoho.com/books/api/v3/sandbox/) · [Zoho organizations](https://www.zoho.com/books/api/v3/organizations/).

## Shopify

- **Owner and setup** · The Shopify app owner declares distribution for the intended approved development store or future allowed merchants. Register a separate research client, pin the approved shop host and exact HTTPS callback, configure the client ID, and put `RESEARCH_SHOPIFY_CLIENT_SECRET` only on the worker. Verify the callback HMAC for the same shop, state and timestamp.
- **Permission and credential** · Use the registry's required read-only scopes. Secure protected customer data approval for any dataset that needs it. Obtain separate `read_all_orders` approval before testing beyond the default 60-day order window. Use expiring offline access and an atomic token pair after refresh. Review uninstall/permission withdrawal and restricted CDN access for separately approved assets.
- **First safe read** · Read the shop and installed scopes through the pinned Admin API, then a synthetic product or order within the entitled date range. Confirm canonical shop ID and origin, absence of write permissions, one version across a repeat, and audited asset checksum only if approved.
- **Blockers and cost** · App distribution review and customer-data and history permissions depend on the scope and store. Confirm development store entitlement and any partner or production charges with the app owner. Provider-specific lost-response recovery and hosted callback logging still need proof. [Protected customer data](https://shopify.dev/docs/apps/launch/protected-customer-data) · [Offline access and rotating refresh](https://shopify.dev/docs/apps/build/security/credentials-and-data/use-expiring-offline-access-tokens).

## Razorpay

- **Owner and setup** · The partner app owner confirms technology partner eligibility and Payments test-mode entitlement, creates separate partner OAuth app credentials and registers the exact research callback. Put `RESEARCH_RAZORPAY_CLIENT_SECRET` only on the worker. Obtain named sandbox merchant consent and pin that bound merchant ID.
- **Permission and credential** · Authorize `scope=read_only`, require positive evidence of it and reject `read_write`. Verify the same merchant and enabled Payments product after exchange and refresh. Check separate QR, settlement and statement entitlements as required.
- **First safe read** · Run provider identity validation then one sandbox Payments list/detail. Confirm exact merchant, payment ID and currency, zero mutation endpoints, and stop at a missing settlement product or unsupported original document.
- **Blockers and cost** · Partner activation, read-only grant support and product/report access need provider confirmation. Fees, document access and any partner charges are unresolved. [Razorpay partner API docs](https://razorpay.com/docs/partners/).

## Shiprocket

- **Owner and setup** · The approved account admin creates a dedicated API user for a disposable account using Settings → API → Add New API User, selects the minimum modules and withholds buyer details. Obtain current proof of the API-user permissions and exact company identity. If read-only scope cannot be proved, require explicit approval for the broader test credential or stop.
- **Permission and credential** · Generate the access token using the provider's login locally under the account owner. Pass only the approved token, company ID and exception reference if applicable into the worker store. Use exact API host and read allowlist. Keep the user password ephemeral. Rotate or revoke the API user through the provider when the trial ends.
- **First safe read** · Fetch one known order/shipment or tracking record, verify the returned company/identity and audit that the only research calls are approved reads. Compare an authorized original export by hash before interpreting native history or billing.
- **Blockers and cost** · Module scopes, sandbox access, native history/report entitlements and plan prices need written confirmation for the named test account. [Shiprocket API-user setup](https://apidocs.shiprocket.in/).

## Delhivery

- **Owner and setup** · The Delhivery account admin obtains a test B2C account, the matching issued token and owner-approved native shipment report. Verify client/account and environment outside the token if the provider offers no self-account introspection. The current research adapter pins the documented production-origin path. The documented staging host requires explicit review and a fixed sandbox-origin adapter change before a sandbox read.
- **Permission and credential** · Require the approved credential type, tracking entitlement, account-bound original report, explicit broader access exception if needed and only its validated AWB cohort. Use the stored-report workflow. The app may request bounded tracking only for verified cohort AWBs.
- **First safe read** · Run a single approved staging tracking request for one report AWB after the host gate. Match exact AWB, report evidence digest and account, then verify unknown or foreign AWBs make no provider call. Record availability of COD, freight, financial and shipment reports separately from tracking.
- **Blockers and cost** · Staging-host review, account/token proof, report schema, tracking and history limits, and any contract charges remain unresolved. [Delhivery staging and tracking API](https://one.delhivery.com/developer-portal/document/b2c/detail/order-tracking).

## Meta Ads

- **Owner and setup** · The Meta app owner and approved advertiser create a test app/account under the correct portfolio, verify app/business as required, and obtain App Review for applicable Advanced Access. Establish the exact account, portfolio membership and attribution/time zone settings.
- **Permission and credential** · Use an approved time-limited worker token with `ads_read` and any separately reviewed read-only business discovery permissions. Reject write, admin and audience/measurement mutation capabilities in the research role. Store token, exact ad account and authorized business IDs only with the worker.
- **First safe read** · Verify token/account identity and currency/time zone, then request one-day account-level Insights for an approved fixture campaign. Validate date, attribution and exact account. Fetch a single creative only through a reviewed CDN rule and compare its hash. Billing, amount spent and invoice evidence have separate entitlements.
- **Blockers and cost** · Review and account access depend on the app, asset and business. Confirm whether test Insights can be populated without paid ad delivery, and obtain separate written approval for any ad spend. [Meta Insights permissions and verification](https://developers.facebook.com/docs/insights/overview).
