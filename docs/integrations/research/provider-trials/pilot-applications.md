# Pilot provider applications — Meta Advanced Access and Razorpay Technology Partner

Drafts for the owner to submit in Threadflo's name. Nothing has been submitted. Requirements were checked against Meta's and Razorpay's documentation on 2026-11-30; confirm each in the dashboards, which are authoritative.

## 0. Shared prerequisites (both applications are blocked until these exist)

| # | Item | Status |
| --- | --- | --- |
| P1 | Public **privacy policy** URL that covers provider data (what is read, why, retention, deletion, contact) | **Built with placeholders**: `/legal/privacy` (includes a Meta Ads section and DPDP Act grievance officer) |
| P2 | Public **terms of service** URL | **Built with placeholders**: `/legal/terms` |
| P3 | **Data deletion** instructions URL (Meta requires it for every live app) | **Built with placeholders**: `/legal/data-deletion` |
| P4 | Threadflo's legal identity: registered name, address, incorporation or GST certificate, a phone and an email on the Threadflo domain | Owner holds these. This is Threadflo's own identity, not test data. |
| P5 | A **hosted** pilot environment with an HTTPS callback, e.g. `https://<pilot host>/api/internal/research/oauth/callback`. Providers will not accept `research.localhost` for production apps, and reviewers must be able to sign in and click through. | **Decision needed**: which host serves pilot connections |
| P6 | A reviewer login on that environment (a researcher account restricted to a demo tenant) | Create after P5 |

## 1. Meta — Advanced Access for `ads_read`

Why: Standard Access only reaches ad accounts owned by people with a role on the app. Reading a pilot merchant's ad account requires **Advanced Access** for `ads_read`, which needs **App Review** and **Business Verification**. Verification is a separate process and can take longer than the review.

### 1.1 Set-up decisions

- Create a **new production app**, `Threadflo` (type Business), owned by Threadflo's real business portfolio. Keep `Threadflo Research (test)` for sandbox work only.
- Request **only `ads_read`** (plus the default `public_profile`). Do not request `ads_management`, `business_management` or any `pages_*` permission. Unneeded permissions are a common rejection reason, and the adapter refuses them anyway.
- Merchant grant flow: **Facebook Login for Business** configuration with `ads_read` and ad-account asset selection.

### 1.2 Open technical risk (check before relying on the business check)

On the sandbox, Meta refused the ad account's `business` field without `business_management` (error #100). If real portfolio-owned accounts behave the same way, the adapter's business-portfolio match cannot run with an `ads_read`-only token. In that case the guarantee must come from the Facebook Login for Business asset selection (the merchant chooses the exact ad account), and the adapter rule needs a reviewed change. Verify this on the first real account before pilot use; do not ask Meta for `business_management` to work around it.

### 1.3 Owner steps

1. **Business Verification**: Meta Business Settings → Security Center → Start verification. Use P4 documents; the domain email must match the website.
2. **App Dashboard → App settings → Basic**: display name `Threadflo`, contact email on the Threadflo domain, P1/P2/P3 URLs, app domain = the P5 host, category "Business and pages", 1024×1024 icon.
3. **Use cases** → "Create & manage ads with Marketing API" → permissions: `ads_read` only.
4. **Facebook Login for Business** → Configuration: token type user access token, permission `ads_read`, assets: ad accounts. Valid OAuth redirect URI = P5 callback.
5. **App Review → Permissions and Features → `ads_read` → Request Advanced Access**, using 1.4–1.6.
6. After approval, switch the app to **Live**.

The dashboard may also list "Ads Management Standard Access" with a call-volume threshold (Meta's pages cite 1,500 calls in 15 or 30 days, and a blog reports 500). That feature raises rate limits; it is not needed for a low-volume pilot. Confirm in the dashboard that `ads_read` Advanced Access does not depend on it.

### 1.4 Use-case description (paste into the `ads_read` request)

> Threadflo is business software for Indian textile and apparel sellers. With the seller's explicit consent, Threadflo reads the seller's own ad accounts to show campaign structure and daily performance alongside the seller's orders, payments and shipments, so the seller can see what their advertising costs relative to what it sells.
>
> We use `ads_read` only, to read: the ad account's currency, time zone and status; campaigns, ad sets and ads (names, objectives, status, budgets); and Ads Insights at account and campaign level (spend, impressions, clicks, reported conversions) for date ranges the seller chooses.
>
> We never create, edit, pause or delete ads, campaigns, audiences or budgets, and we do not request `ads_management`, `business_management` or any Page permission. We do not read user-level or audience-membership data. The seller connects through Facebook Login for Business, selects the specific ad accounts to share, and can disconnect at any time in Threadflo or in Facebook Business Integrations. On disconnection the stored token is deleted. Data is retained only as stated in our privacy policy.

### 1.5 Reviewer instructions

> 1. Open `<P5 host>` and sign in with the reviewer account `<P6 login>` (password provided in the review form's credentials field).
> 2. Go to More → Connections → Meta Ads and click Connect with Facebook.
> 3. Complete Facebook Login for Business and select an ad account you administer.
> 4. Threadflo shows the connected ad account with its currency and time zone. Open Campaigns to see the campaign list, and Performance to see daily spend and impressions for the last 7 days.
> 5. Click Disconnect to revoke access. Threadflo deletes the token.
>
> Threadflo only displays this data; there are no controls that change anything in Meta.

### 1.6 Screencast script (about 2 minutes; English UI; show the full browser address bar)

1. Threadflo sign-in, then the Integrations page.
2. Click Connect Meta Ads. Facebook Login for Business opens and shows the `ads_read` permission; select one ad account; confirm.
3. Back in Threadflo: the connected account (ID, currency, time zone).
4. The campaigns list, then daily Insights for a date range.
5. Point out that there are no edit controls.
6. Disconnect, and show the account removed.
7. Optional: Facebook Settings → Business Integrations showing the app, then remove it.

**Built (not yet live-tested):** More → Connections → **Meta Ads** (`/more/integrations/meta-ads`): Connect with Facebook (Login for Business, `config_id`), choose an ad account, account details, daily spend/impressions/clicks for the last 7 days, campaigns, Disconnect (revokes the grant with `DELETE /me/permissions` and deletes the stored token). Tests: `node --import tsx scripts/meta-ads-integration-tests.mts`.

Server settings for the pilot host: `META_APP_ID`, `META_APP_SECRET`, `META_LOGIN_CONFIG_ID`, `META_REDIRECT_URI` (`https://<P5 host>/api/integrations/meta-ads/callback`), `META_TOKEN_ENCRYPTION_KEY` (32-byte base64). Migration `20261130020000_meta_ads_connections.sql` (not applied anywhere). Every legal placeholder lives in `app/legal/legal.tsx` (`LEGAL`).

## 2. Razorpay — Technology Partner (OAuth, `read_only`)

Why: a read-only "Connect with Razorpay" flow needs Threadflo enrolled as a **Technology Partner**. Applications are created in the Partner Dashboard only after enrollment, which starts through Razorpay support. Ordinary API keys can move money, so the adapter refuses them.

Razorpay documents `read_only` as access to all resources with GET requests (payments, orders, refunds and so on). RazorpayX (payouts) uses a separate `rx_read_only` scope, which we do not need.

### 2.1 Owner steps

1. Send the email below from a Threadflo-domain address via https://razorpay.com/support → Partners (or to your account manager if you have one).
2. Once enrolled: Partner Dashboard → create a **test** application first. Redirect URI = P5 callback. Store `RESEARCH_RAZORPAY_CLIENT_ID` / `RESEARCH_RAZORPAY_CLIENT_SECRET` in Keychain (never in chat).
3. Run the planned test-mode trial (owner checklist R1–R5). Then create the live application for the pilot.

### 2.2 Email (replaces the earlier test-mode-only draft for the pilot)

**Subject**: Technology Partner enrollment — read-only OAuth for a seller analytics integration

> Hello Razorpay Partnerships team,
>
> Threadflo (`<registered company name>`, `<website>`) builds business software for Indian textile and apparel sellers. We would like to enroll as a **Technology Partner** so sellers who use Razorpay can connect their account to Threadflo through OAuth with the **`read_only`** scope.
>
> With the seller's consent, Threadflo reads payments, orders, refunds and settlements to reconcile them with the seller's orders, shipments and accounting. We do not create payments, issue refunds, move funds or change any merchant setting, and we will never request `read_write`.
>
> Please could you:
> 1. Enroll our Razorpay account `<merchant ID>` as a Technology Partner and enable OAuth applications in the Partner Dashboard (test first, then live).
> 2. Confirm that `read_only` grants GET access only, and whether settlements and settlement reconciliation (`/settlements`, `/settlements/recon/combined`) are available under `read_only`.
> 3. Confirm how a merchant revokes our application, whether refresh tokens rotate on use, and token lifetimes.
> 4. Tell us about any review, security questionnaire or agreement we need to complete, and the expected timeline.
>
> We plan a small pilot with a handful of consenting sellers early next year.
>
> Thank you,
> `<name>`, `<role>`, Threadflo
> `<phone>`

## 3. Order of work

1. P1–P3 (policy pages) and P5 (pilot host) block both applications. Start these first; the policy text should be reviewed by whoever handles Threadflo's legal matters.
2. Send the Razorpay email now: it does not need P1–P6 to start the conversation.
3. Start Meta Business Verification now: it needs only P4 and the website.
4. Build the pilot-facing Meta connect, Insights and Disconnect screen, then record the screencast and submit App Review.

Sources: Meta [authorization](https://developers.facebook.com/docs/marketing-api/get-started/authorization), [access levels](https://developers.facebook.com/documentation/development/graph-api/overview/access-levels), [permissions reference](https://developers.facebook.com/docs/permissions); Razorpay [OAuth integration steps](https://razorpay.com/docs/partners/technology-partners/onboard-businesses/integrate-oauth/integration-steps), [OAuth overview](https://razorpay.com/docs/partners/platform/payments-oauth/).
