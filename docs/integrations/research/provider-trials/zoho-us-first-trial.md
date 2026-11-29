# Zoho Books US — first actual trial

The owner created **Threadflo Test Textiles** on Zoho Books **US Student Edition**, valid until 28 November 2027. The trial uses the existing `zoho.books.com` adapter. The India adapter (`zoho.books.in`) is unchanged and stays reserved for future merchant trials.

| Item | Value |
| --- | --- |
| Adapter | `zoho.books.com` (adapter version 0.1.0, unchanged) |
| Accounts / API origins | `https://accounts.zoho.com` / `https://www.zohoapis.com/books/v3` |
| Egress allowlist (one provider per session) | `accounts.zoho.com`, `www.zohoapis.com` |
| OAuth client | Server-based client in `https://api-console.zoho.com`; Keychain `ZOHO_RESEARCH_CLIENT_ID_COM` / `ZOHO_RESEARCH_CLIENT_SECRET_COM` |
| Redirect URI | `https://research.localhost:8443/api/internal/research/oauth/callback` |
| Organization ID | `949157003` (confirmed by the owner, 29 Nov 2026) |
| Currency | USD (the organization's own currency). The seeder refuses any org whose currency is not USD. |
| Stage 1 (identity) | `ZohoBooks.settings.READ` only → `GET /organizations` → you confirm the organization → owner binding |
| Stage 2 (collection) | Reauthorize the same connection with `ZohoBooks.settings.READ` + `ZohoBooks.invoices.READ` → one invoice list for the single seeding day |
| Expected result | 4 invoices (TTT-1001, TTT-1002, TTT-1003, TTT-1005). TTT-1004 is cancelled and TTT-1006's payment failed, so neither has an invoice. Totals in [expected-results.json](manifest/expected-results.json) → `zoho.invoiceTotals`, in USD |

## Student Edition entitlement and permitted use: what is and isn't verified

- **Public documentation does not settle it.** Zoho documents Student Edition only as an India launch (free for one year, aimed at students practising with a mock organization). I found no Zoho page for a US Student Edition, and no page stating whether Student Edition includes API access or OAuth clients, or which plan's limits it follows. Sources: [launch post](https://zoho.com/blog/books/student-edition-launch.html), [India landing page](https://www.zoho.com/in/books/students/).
- **Daily API limits** depend on the plan: Free 1,000/day, Standard 2,000, Professional 5,000, Premium and above 10,000. The per-minute limit is 100 requests per organization, with 5 concurrent calls on Free ([Zoho KB](https://www.zoho.com/books/kb/automation/per-day-api-limit.html), [API v3](https://www.zoho.com/books/api/v3/)). The whole trial plus seeding needs about 40 calls, so even the lowest limit is plenty.
- **Permitted use.** Zoho's general terms allow "personal and business use". They prohibit using the Services "for any form of competitive or benchmarking purposes" and sharing a licence between people ([Zoho Terms](https://www.zoho.com/terms.html)). Testing our own read-only integration against fictional data is integration testing, not benchmarking Zoho. Student Edition's own terms are not published, though, so this is not confirmed.
- **Verified on the account before going ahead:**
  1. You check the in-app terms and plan (step V1 below).
  2. The seeder's first call, `GET /organizations`, records the org's `plan_name` and currency, and refuses anything other than Threadflo Test Textiles in USD.
  3. Stage 1 of the trial records the plan the adapter observes.

  If any of these shows no API access, or terms excluding integration testing, we stop and switch to a Free-plan organization.

## Remaining manual steps (in order)

| # | Where | What to do |
| --- | --- | --- |
| V1 | https://books.zoho.com → Settings → Subscription (or your profile → Subscription) | Confirm the plan name and expiry, and whether **Developer Space / API** appears under Settings → Developer Space. Then open the Student Edition terms linked from that page or from your sign-up email, and tell me whether they restrict API or integration use. Paste only the plan name and any restriction wording. |
| V2 | Settings → Organization Profile | Confirm the currency is **USD** (Organization ID 949157003 is confirmed). |
| V3 | Settings → Preferences → General / Email notifications | Confirm automatic emails to customers are off. All fictional contacts use `.invalid` emails anyway. |
| Z3 | https://api-console.zoho.com → **Add Client** → **Server-based Applications** | Client name `Threadflo Research (test)`. Homepage URL `https://research.localhost:8443`. Authorized Redirect URI exactly `https://research.localhost:8443/api/internal/research/oauth/callback`. Click Create. Then in your own Terminal store the two values (each command prompts with hidden input): `security add-generic-password -U -a threadflo-research-local -s ZOHO_RESEARCH_CLIENT_ID_COM -w` and `security add-generic-password -U -a threadflo-research-local -s ZOHO_RESEARCH_CLIENT_SECRET_COM -w`. If the console refuses the `research.localhost` redirect or the Student Edition account cannot create a client, tell me the exact message. |
| Z4 | https://api-console.zoho.com → **Add Client** → **Self Client** → Create → **Generate Code** tab | Scope `ZohoBooks.fullaccess.all`, time duration 10 minutes, description `TTT seeding`. Copy the code. Then within 10 minutes, in the worktree folder: `npm run research:seed-token -- zoho com`. It asks for the code and the Self Client ID and secret with hidden input, and stores a one-hour **seeding** token in Keychain. Research never uses this credential. |
| Z5 | Chat | Say *"Zoho US ready"* and include the plan name from V1. I then run the seeder (`SEED_APPROVED_ACCOUNT=zoho:com:949157003`) and report the created IDs and the seeding day. |
| L1–L4 | [Owner checklist](owner-checklist.md#l-local-environment-about-10-minutes-once) | Still needed before enrollment: approve the release-verification exception, choose the researcher identity project, trust the local certificate, and approve your researcher grant. |
| Z6 | Chat | Approve the exact trial I send you: organization `949157003`, origins above, dataset `invoices`, the seeding day, a 30-minute enrollment window and a 24-hour expiry. |
| Z7 | `https://research.localhost:8443/internal/research` | Sign in → Threadflo Test Textiles → **Zoho Books (United States)** → Connect. On Zoho's consent page, check that it requests **settings read only**, then Accept. Tell me the organization name and ID the Explorer shows. I bind it, and you approve the second consent page (settings + invoices read). |
| Z8 | After the trial | https://accounts.zoho.com → **Sessions → Connected Apps** (or Security → Connected Apps) → revoke `Threadflo Research (test)`. Delete the Self Client from api-console.zoho.com. |

I run everything else: seeding, the deployment and approval SQL, the collector session through the US-only egress proxy, the one-day collection, the comparison with the manifest, and the wrong-account and expiry checks.

## Progress (29 November 2026)

- Owner confirmed organization `949157003`. Stored in Keychain: research client ID (US), research client secret (US) and the seeding token.
- **API entitlement confirmed on the account.** `GET /organizations` with the seeding token returned HTTP 200: Threadflo Test Textiles, USD, U.S.A, `version: us`, `plan_name: STUDENT EDITION`, `plan_period: 1 year`. Whether Student Edition's terms allow integration testing is still for the owner to confirm (step V1).
- **Seeded** at 09:25 UTC with `SEED_APPROVED_ACCOUNT=zoho:com:949157003`: 6 contacts (4 customers, 2 vendors), 9 items, 4 invoices marked sent (no email), 4 customer payments, 1 credit note, all dated **2026-11-29**. Invoice totals in USD match `manifest/expected-results.json` exactly: TTT-1001 2396.00, TTT-1002 3248.10, TTT-1003 2297.00, TTT-1005 5545.00. Provider IDs are in the local apply log `.research-seed/zoho-apply.json`.
- The first-trial invoice window is therefore **2026-11-29** (one day).
- **Open:** the stored research client secret is the one that was exposed in the Terminal. Regenerate it in the API Console and re-store it before enrollment (Z7).
- **Accepted risk (owner, 29 Nov 2026):** the owner chose to keep the research client secret that appeared in their local Terminal (it also passed through this session's model context) for the disposable test client. It must be regenerated, or the client deleted, at the end of the trial (step Z8), and it must never be used for a merchant.

## Authorization package awaiting owner approval

Nothing below is recorded until the owner approves it in chat. Until then the database has no deployment, approval or live reference, and every live policy is refused.

| Record | Exact values |
| --- | --- |
| Release | commit `fd880f1eb1e8b93c4ac4eee5b40003d7ba581cb8`, build digest `sha256:b0effab9813c87f642f313a787f587bb636ec6393d01fbd18efb323f8d80e63b`, worker login `rw_fd880f1eb1e8`, reviewer verification `local-verify:sha256:df31e27480e2ee32080b7e878ba033c7faf50f145429618332e56705aae27b6a` (zero problems). The rehearsal login `rw_ebe5c81a7fd5` is disabled. |
| Deployment (`trial_deployments`) | environment `local-mac-ttt`, the digest and worker login above, attestation = the verification reference, expires 24 hours after recording |
| Tenant | `Threadflo Test Textiles (Zoho US disposable)`, consent reference `owner-chat-2026-11-29` (the owner owns the account), consent expires in 7 days, retention until 2026-12-31 |
| Researcher grant | owner, scopes `read, manage, import` on this tenant, expires in 7 days. No `sensitive`, `export` or `delete`. |
| Provider approval | `zoho.books.com`, adapter 0.1.0, organization `949157003`, API `https://www.zohoapis.com`, accounts `https://accounts.zoho.com`, dataset `invoices`, window 2026-11-29 to 2026-11-29, enrollment open for 30 minutes, expires in 24 hours |
| Live reference | `zoho-us-ttt-2026-11-29`, recorded with `research:admin -- live-authorize`. The session runs with `RESEARCH_LIVE_MODE=authorized`, `RESEARCH_LIVE_PROVIDERS=zoho.books.com` and egress to the two Zoho hosts only. |
| Provider calls this admits | Stage 1: token exchange and `GET /organizations`. Stage 2, after the owner binds the organization: token refresh, `GET /organizations` and `GET /books/v3/invoices?organization_id=949157003&date_start=2026-11-29&date_end=2026-11-29`. Nothing else. |
| Researcher sign-in | Owner's choice (L2). Recommended: the existing production Supabase auth project, signing in with the owner's own Threadflo account. The broker only verifies the sign-in and writes nothing there. |
- **Correction (owner decision, 29 Nov 2026):** researcher sign-in uses the **staging** Supabase project (`zfxf…`), not production (`heda…`) as the package first said. I had configured staging while calling it production. The local web app now declares `SATVASEEKR_APP_ENV=staging` so the app's environment-binding check accepts it. The broker only verifies sign-ins; nothing is written to that project.

## First actual trial — results (29 November 2026, 09:53–09:57 UTC)

**Outcome: passed, with two adapter findings.** This is the first real provider acceptance in the programme: one provider, one disposable organization, one approved day.

| Check | Result |
| --- | --- |
| Release | `fd880f1e`, image `sha256:b0effab9…`, reviewer verification with zero problems before and during the session (`local-verify:sha256:df31e274…`, `…25971a19…`) |
| Stage 1 (identity) | `oauth_connect` succeeded at 09:53:11. Connection `75322f90…`, org `949157003` "Threadflo Test Textiles", granted `ZohoBooks.settings.READ` only. The owner-approved binding was accepted by the database trigger. |
| Stage 2 (collection grant) | Same connection, credential epoch 1, granted exactly `ZohoBooks.settings.READ, ZohoBooks.invoices.READ` (consent page listed only these two). |
| First dataset | Invoices for 2026-11-29: 1 page, **4 records**: INV-000001…4 = TTT-1001 2396.00, TTT-1002 3248.10, TTT-1003 2297.00, TTT-1005 5545.00 USD, all paid. **Matches `expected-results.json` exactly.** |
| Egress | 8 allowed connections in total, all to `accounts.zoho.com` or `www.zohoapis.com`. None to any other host. No new connection after any refusal. |
| Out-of-scope dataset (`contacts`) | Refused before any provider call ("dataset … outside the trial approval") |
| Out-of-window range (2026-11-28..29) | Refused before any provider call ("collection window … outside the trial approval") |
| Repeat of the same day | Completed, but created 4 new versions (finding 1) |
| Provider approval revoked | Next collection refused ("no current account-specific approval") with no egress |
| Emergency stop | Collector and proxy stopped; 0 active approvals, 0 deployments, no live reference; release logins disabled. Evidence retained in the research DB. |
| Not exercised live | Wrong account (no second organization exists; covered by P10 and the binding trigger); two-collector refresh race; expiry by elapsed time (covered by D05) |

### Findings (need a reviewed adapter release before any merchant use)

1. **Volatile `invoice_url` defeats version deduplication.** Zoho returns a different signed link on every request, so identical invoices produced a second version whose only changed path is `invoice_url`. Fix: exclude volatile signed-URL fields from the version hash, keeping them out of the stored payload or recording them as observation metadata. Fixtures never showed this behaviour.
2. **`invoice_url` is a sensitive capability URL that is stored and displayed unmasked.** It is a `zohosecurepay.com` payment-portal link to the customer's invoice. Fix: add it (and `invoice_url`-style portal links on other modules) to `sensitivePaths`, or drop it. Here it points only at fictional invoices.
3. **Explorer has no stage-2 control.** "Reauthorize" appears only when a connection has lost authorization. Stage 2 was started with the identical `oauth_begin` API request from the owner's session. Fix: show "Complete collection authorization" for a bound trial connection that holds only the identity grant.
4. Local launcher defects found and fixed during the session: a plain-HTTP broker origin (refused by design), Next's origin differing behind a TLS front, and the web tier not receiving the trial settings (which would have requested all READ scopes; nothing was sent). Fixed in commits on PR #52; the collector release was unchanged.

### Owner clean-up (still to do)

- https://accounts.zoho.com → Security → **Connected Apps** (or Sessions → Connected Apps) → revoke **Threadflo Research**.
- https://api-console.zoho.com → delete the **Threadflo Research** client (its secret was exposed) and the **Self Client** used for seeding.

### Findings fixed (29 November 2026)

- **Findings 1 and 2:** `zoho` adapter **0.1.1** drops every top-level string `*_url` field (Zoho's signed portal and payment links, such as `invoice_url`) from the stored payload. Only the field names are kept, as provenance (`omitted_signed_links`). Unchanged invoices now deduplicate, and no capability link is stored. Test P11.
- **Finding 3:** the Explorer shows **Complete collection authorization** on an active Zoho connection that holds only `ZohoBooks.settings.READ`, and sends the same `oauth_begin` request as Reauthorize. Test P12.
- `test:research:ci`: 33/33 suites pass (provider-trial-authority 17/17).
- The adapter version changed, so any further Zoho trial needs a new release (`research:local -- release`), a fresh reviewer verification, and a new approval with `adapter_version = '0.1.1'`. The existing connection was enrolled under 0.1.0 and stays revoked.
- The first trial's 8 stored versions (fictional invoices, including the signed links that were collected then) remain in the local research database as evidence of the finding. They can be purged through the Explorer's purge action on request.
