# Owner checklist — one pass

Do these in order whenever convenient; each block is independent. Never paste a password, OTP, token or secret into chat. When a step says **"store in Keychain"**, run the given `security` command in your own terminal; it prompts for the value so it never appears in shell history.

Expected cost for every block: **₹0 / $0** if you stay on the named free plan or test mode. Stop if any screen asks for payment, a wallet recharge, KYC for live mode or ad spend.

## 0. Decide once

- [ ] Choose the trial environment: **local protected trial** (recommended, $0) or minimal hosted (~$37–49/month). See [local trial environment](local-trial-environment.md#decision-needed). Reply in chat with "local" or "hosted".
- [ ] Reply in chat with the names you approve, for example: *"Approved disposable accounts: Zoho org 'Threadflo Test Textiles (Disposable)', Shopify dev store threadflo-test-textiles.myshopify.com."* I seed and connect only what you name.

## 1. Zoho Books (first trial)

| Step | Where | What to enter / do | Authorization |
| --- | --- | --- | --- |
| 1.1 | https://www.zoho.com/in/books/ → **Sign up free** (use a new Zoho account, not the operational one) | Organization name `Threadflo Test Textiles (Disposable)`, country India, currency INR, time zone Asia/Kolkata. Choose the **Free** plan. Leave GST registration **off** (no GSTIN). Do not start a paid-edition trial. | Your new Zoho login |
| 1.2 | Zoho Books → Settings → Organization profile | Copy the **Organization ID** into chat (it is not a secret). | — |
| 1.3 | Zoho Books → Settings → Preferences → Customers & Vendors / Email notifications | Confirm automatic email to customers is off. | — |
| 1.4 | https://api-console.zoho.in → **Add Client → Server-based Applications** | Name `Threadflo Research (test)`, homepage `https://research.localhost`, redirect URI exactly the value I give after decision 0 (for local: `https://research.localhost/api/internal/research/oauth/callback`). Then store the client ID and secret: `security add-generic-password -a threadflo-research -s ZOHO_RESEARCH_CLIENT_ID_IN -w` and `... -s ZOHO_RESEARCH_CLIENT_SECRET_IN -w` | Zoho developer console, same login |
| 1.5 | https://api-console.zoho.in → **Add Client → Self Client** | Scope `ZohoBooks.fullaccess.all`, duration 10 minutes, description "TTT seeding". Generate the code, then exchange it in your own terminal within 10 minutes (prompts hide every value): `read -s "c?code: " && read -s "i?self-client id: " && read -s "s?self-client secret: " && curl -s https://accounts.zoho.in/oauth/v2/token --data-urlencode grant_type=authorization_code --data-urlencode "code=$c" --data-urlencode "client_id=$i" --data-urlencode "client_secret=$s" | python3 -c 'import json,sys,subprocess; t=json.load(sys.stdin)["access_token"]; subprocess.run(["security","add-generic-password","-U","-a","threadflo-research","-s","ZOHO_SEED_ACCESS_TOKEN","-w",t],check=True); print("stored")'`. The access token lasts one hour. This seeding credential is separate from research and is deleted after seeding. | Same login |

After 1.2 and 1.5, tell me "Zoho ready". I seed the data, then send the approval SQL for you to run as research owner.

## 2. Shopify (second trial)

| Step | Where | What to enter / do | Authorization |
| --- | --- | --- | --- |
| 2.1 | https://dev.shopify.com → sign up / sign in → create an organization `Threadflo Test` | Free. | Shopify account |
| 2.2 | Dev Dashboard → **Stores → Create store → Dev** (or let me run `shopify store create dev` after you sign in to Shopify CLI in a terminal) | Store name `Threadflo Test Textiles`, domain `threadflo-test-textiles`, **no** demo data. Settings → General → currency INR, time zone Asia/Kolkata. | Org owner |
| 2.3 | Dev Dashboard → **Apps → Create app** `Threadflo Research (test)` | Scopes `read_products, read_orders, read_locations, read_inventory`; redirect URL as in 1.4; enable expiring offline tokens; protected customer data → request level 1 for orders (dev-store use). Store `RESEARCH_SHOPIFY_CLIENT_ID` and `RESEARCH_SHOPIFY_CLIENT_SECRET` in Keychain. | Org owner |
| 2.4 | Dev Dashboard → **Apps → Create app** `TTT Seeder (test)` | Scopes `write_products, write_inventory, write_locations, write_orders, write_merchant_managed_fulfillment_orders`. Install on the dev store only. Store its Admin API token as `SHOPIFY_SEED_ADMIN_TOKEN`. I uninstall it after seeding. | Org owner |
| 2.5 | Shopify admin → Settings → Notifications | Confirm customer notifications are off or route to `.invalid` addresses only (all seeded customers use `.invalid`). | Store owner |

Tell me "Shopify ready".

## 3. Razorpay (test mode; partner approval runs in parallel)

| Step | Where | What | Authorization |
| --- | --- | --- | --- |
| 3.1 | https://dashboard.razorpay.com/signup | Create an account for `Threadflo Test Textiles`. Stay in **Test Mode**; do not submit live KYC. | Your login |
| 3.2 | Dashboard (Test Mode) → Account & Settings → API Keys → Generate test key | Store `RAZORPAY_TEST_KEY_ID` (`rzp_test_…`) and `RAZORPAY_TEST_KEY_SECRET` in Keychain. Used only for seeding orders/refunds. | Your login |
| 3.3 | Send the [Razorpay partner request](access-requests.md#razorpay) from the account email | Asks for Technology Partner access with `read_only` OAuth in test mode. | You send it |
| 3.4 | After I create test orders: open each Razorpay test payment link I provide and pay with a test instrument from Razorpay's own test-card page; use the documented failure instrument for TTT-1006. | No real money; test mode only. | Your browser |

## 4. Shiprocket (needs your explicit exception)

| Step | Where | What | Authorization |
| --- | --- | --- | --- |
| 4.1 | https://app.shiprocket.in/register | Free plan, company `Threadflo Test Textiles`. **Do not** recharge the wallet. | Your login |
| 4.2 | Settings → Communication / Notifications | Turn off buyer SMS, WhatsApp and email notifications. | — |
| 4.3 | Settings → API → Configure → **Create an API user** | Email `api-research@<your domain>` (must differ from the login). Modules: Orders and Shipments **view** only where offered; buyer details **hidden**. The password is emailed to the account owner. Screenshot the module selection for the record. | Account owner |
| 4.4 | Send the [Shiprocket request](access-requests.md#shiprocket) | Asks for a sandbox or written confirmation of read-only module scope. | You send it |
| 4.5 | In chat: *"I approve a broad Shiprocket credential exception SR-EXC-… for company <id>, read-only use, until <date>."* | Required by the approval table. | You |

## 5. Delhivery (provider intervention)

- [ ] 5.1 Send the [Delhivery staging request](access-requests.md#delhivery). Nothing else until they reply with a staging account, token and AWBs.
- [ ] 5.2 When received, store `DELHIVERY_STAGING_TOKEN` in Keychain and approve exception `DLV-EXC-…` in chat as in 4.5.

## 6. Meta Ads

| Step | Where | What | Authorization |
| --- | --- | --- | --- |
| 6.1 | https://developers.facebook.com/apps → Create app → type **Business** | Name `Threadflo Research (test)`, attach to a test business portfolio `Threadflo Test Textiles` (create it at https://business.facebook.com if needed). No business verification is needed for a sandbox account. | Your Meta login |
| 6.2 | App → Use cases → add **Create & manage ads with Marketing API** → Tools → **Create sandbox ad account** | Currency INR, time zone Asia/Kolkata. Copy the `act_…` ID and business ID into chat. One sandbox account per app. | App admin |
| 6.3 | Same Tools page → generate token with **ads_read** only | Store as `META_RESEARCH_TOKEN`. | App admin |
| 6.4 | Same page → generate a second token with **ads_management** for the sandbox account | Store as `META_SEED_TOKEN`; used only to create the two PAUSED sandbox campaigns, then discarded. Sandbox ads never deliver or spend. | App admin |

## After everything

I report which accounts are bound, run each first trial in the order Zoho → Shopify → Razorpay → Shiprocket → Delhivery → Meta, and give you the revoke steps for each provider console.
