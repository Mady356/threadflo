# Owner checklist — everything you personally need to do

The environment is local: $0 incremental cost. Do the blocks in order; within a block each step names the exact page. Never paste a password, OTP, token or secret into chat. Where a step says **Keychain**, run the given command in your own Terminal: it prompts for the value, so it never appears on screen or in shell history:

```bash
security add-generic-password -U -a threadflo-research-local -s <NAME> -w
```

Stop and tell me if any screen asks for payment, a wallet recharge, live-mode KYC, a paid plan or ad spend.

## L. Local environment (about 10 minutes, once)

| # | Action | Details |
| --- | --- | --- |
| L1 | Approve the release-verification exception | Read [release-verification.md](release-verification.md). Reply in chat with the approval sentence it gives, and name the reviewer (yourself or a second person). |
| L2 | Choose the researcher identity project | Researchers sign in to the Explorer through the existing Supabase auth project; the broker only verifies sign-ins and writes nothing there. Reply with which project to use (normally production `app.threadflo.in`). Then store its URL and its **public** anon key in Keychain as `identity-supabase-origin` and `identity-supabase-public-key` (Supabase dashboard → Project Settings → API). |
| L3 | Trust the local HTTPS certificate | After I first run `npm run research:local -- web`, open Keychain Access → File → Import Items → choose `.research-local/tls/cert.pem` in the worktree → double-click "research.localhost" → Trust → "Always Trust". |
| L4 | Approve your researcher grant | Reply: *"Grant me read, manage, import on tenant Threadflo Test Textiles until <date>."* I then run the `research:admin` commands, which record you as the granting owner. |

## Z. Zoho Books — first actual trial (about 15 minutes)

> **Updated:** the organization was created on the **US** data centre (Student Edition). Follow [zoho-us-first-trial.md](zoho-us-first-trial.md) instead of the India steps below, which stay for future India merchant trials.

| # | Where | What to enter | Authorization / cost |
| --- | --- | --- | --- |
| Z1 | https://www.zoho.com/in/books/signup/ (the sign-in page is already open in the Claude browser pane) | Use a new Zoho account dedicated to testing. Organization name **Threadflo Test Textiles**, country India, currency INR, time zone Asia/Kolkata. Choose the **Free** plan; do not start a paid-edition trial. Leave GST **unregistered** (no GSTIN). Accept the terms yourself. | Your new login; ₹0 |
| Z2 | Zoho Books → Settings (gear) → Organization Profile | Paste the **Organization ID** into chat (it is not a secret). | — |
| Z3 | https://api-console.zoho.in → Add Client → **Server-based Applications** | Client name `Threadflo Research (test)`. Homepage `https://research.localhost:8443`. Authorized redirect URI exactly `https://research.localhost:8443/api/internal/research/oauth/callback`. Create, then store **Client ID** → Keychain `ZOHO_RESEARCH_CLIENT_ID_IN` and **Client Secret** → Keychain `ZOHO_RESEARCH_CLIENT_SECRET_IN`. | Same login; ₹0 |
| Z4 | https://api-console.zoho.in → Add Client → **Self Client** → Generate Code | Scope `ZohoBooks.fullaccess.all`, time 10 minutes, description `TTT seeding`. Then within 10 minutes run `npm run research:seed-token -- zoho` in the worktree. It prompts for the code and the Self Client ID/secret with hidden input, and stores a one-hour seeding token in Keychain. This credential is used only to create the fictional data and is separate from research. | Same login; ₹0 |
| Z5 | Chat | *"Zoho ready."* I seed 6 contacts, 10 items, 4 invoices (marked sent, no email), 4 payments and 1 credit note, and record the seeding day. | — |
| Z6 | Chat | Approve the exact first trial I send you: organization ID, India origins, dataset `invoices`, the one seeding day, a 30-minute enrollment window and a 24-hour expiry. | Explicit approval |
| Z7 | Explorer (`https://research.localhost:8443/internal/research`) | Sign in, choose Threadflo Test Textiles → Zoho Books (India) → Connect. Approve the Zoho consent screen (settings read only), then confirm in chat that the organization shown is yours. I bind it; you approve the second consent screen (adds invoices read). | Your consent on Zoho's page |
| Z8 | After the trial | https://accounts.zoho.in/home → Connected Apps → revoke `Threadflo Research (test)`. | — |

## S. Shopify — second trial (about 15 minutes)

| # | Where | What to enter | Authorization / cost |
| --- | --- | --- | --- |
| S1 | https://dev.shopify.com (log-in page open in the Claude browser pane) | Sign in or create a Shopify account. Create an organization **Threadflo Test**. Accept the Partner terms yourself. | Free |
| S2 | Dev Dashboard → Stores → Create store → **Dev** | Name **Threadflo Test Textiles**; domain `threadflo-test-textiles` (or the closest available, which you tell me). No demo data. Then in the store admin: Settings → General → currency **INR**, time zone Asia/Kolkata. Settings → Notifications → turn off customer notifications. | Free dev store |
| S3 | Dev Dashboard → Apps → Create app `Threadflo Research (test)` | Scopes exactly `read_products,read_orders,read_locations,read_inventory`. Redirect URL `https://research.localhost:8443/api/internal/research/oauth/callback`. Use expiring offline tokens. Protected customer data → request the level-1 order fields for development-store use. Store **Client ID** → Keychain `RESEARCH_SHOPIFY_CLIENT_ID` and **Client secret** → `RESEARCH_SHOPIFY_CLIENT_SECRET`. | Free |
| S4 | Dev Dashboard → Apps → Create app `TTT Seeder (test)` | Scopes `write_products,write_inventory,write_locations,write_orders,write_merchant_managed_fulfillment_orders`. Install on the dev store only. Store its Admin API access token → Keychain `SHOPIFY_SEED_ADMIN_TOKEN`. I uninstall it after seeding. | Free |
| S5 | Chat | *"Shopify ready: <store domain>."* I seed 2 locations, 10 variants, 6 orders, 5 fulfilments, a refund and a cancellation, with all notifications suppressed. | — |
| S6 | Chat + Explorer | Approve the exact trial (shop, `shop` + `orders`, the seeding day), then install the research app from the Explorer's Connect button. | Explicit approval |

## R. Razorpay — third trial (test mode; partner access runs in parallel)

| # | Where | What | Authorization / cost |
| --- | --- | --- | --- |
| R1 | https://dashboard.razorpay.com/signup | Business name **Threadflo Test Textiles**. Stay in **Test Mode** (toggle at the top); do not submit live KYC. | ₹0 |
| R2 | Dashboard (Test Mode) → Account & Settings → API Keys → Generate Test Key | Store Key ID (`rzp_test_…`) → Keychain `RAZORPAY_TEST_KEY_ID` and secret → `RAZORPAY_TEST_KEY_SECRET`. These are used only by the seeder; research never uses key pairs. | ₹0 |
| R3 | Email/ticket | Send the [Razorpay partner request](access-requests.md#razorpay) to obtain `read_only` partner OAuth in test mode. | Provider decision |
| R4 | Browser, after I create the 6 test orders | Open each test checkout link I give you and pay with an instrument from Razorpay's own test-card page (https://razorpay.com/docs/payments/payments/test-card-details/); use a documented failing instrument for TTT-1006. Test mode only. | No real money |
| R5 | When partner access is granted | Partner dashboard → create test application, redirect `https://research.localhost:8443/api/internal/research/oauth/callback`; store `RESEARCH_RAZORPAY_CLIENT_ID` / `RESEARCH_RAZORPAY_CLIENT_SECRET` in Keychain. | Provider-enabled |

## P. Parallel requests (send now; nothing else until they reply)

- **Delhivery:** send the [staging request](access-requests.md#delhivery).
- **Shiprocket:** create the free account at https://app.shiprocket.in/register (no wallet recharge). Settings → Communication: turn off buyer SMS, WhatsApp and email. Send the [Shiprocket request](access-requests.md#shiprocket). Do **not** approve a broad-credential exception yet; I will bring you its exact wording for review.
- **Meta:** https://developers.facebook.com/apps → Create app (type Business) `Threadflo Research (test)`, add the "Create & manage ads with Marketing API" use case. Paste the app ID into chat. The sandbox ad account and tokens come later.

That is the complete list. Everything else (seeding, approvals SQL, enrollment, collection, comparison, revocation checks) I run once these are done.
