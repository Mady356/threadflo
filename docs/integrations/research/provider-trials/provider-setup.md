# Provider setup

A = I can do it now. B = I can do it after the owner signs in. C = needs explicit owner approval in chat. D = needs the provider.

What this session can use: local shell, PostgreSQL 17, Docker, Node 22, `gh` (signed in), `vercel` CLI (signed in), AWS CLI (IAM user without EC2/ECS read), the built-in browser and Claude in Chrome (can drive dashboards only after the owner signs in; never enters passwords or OTPs), macOS Keychain via `security` for owner-entered secrets. Not available: Shopify CLI (installable with `npm i -g @shopify/cli` on approval), Azure CLI, Supabase CLI, a public HTTPS tunnel.

Facts marked *verify* come from current public documentation and must be confirmed on the real account before the trial.

## Zoho Books — trial 1

- **Environment**: India data centre. Accounts `https://accounts.zoho.in`, API `https://www.zohoapis.in/books/v3`. Adapter `zoho.books.in`. Callback `/api/internal/research/oauth/callback` on the chosen HTTPS host.
- **Account**: a new Free-plan organization is preferable to a paid-edition trial (no expiry). The Free plan has a 1,000 API calls/day cap, ample for one invoice day. Zoho Books Sandbox is edition-dependent and not needed. *verify* Free-plan availability at signup.
- **Client**: separate **server-based** client in `api-console.zoho.in`, never the operational Zoho app. The two-stage process is unchanged: identity stage requests `ZohoBooks.settings.READ`, owner binds the verified organization, reauthorization adds `ZohoBooks.invoices.READ`, then one approved invoice day.
- **Test data**: `npm run research:seed -- apply zoho in <org_id>` creates 6 contacts, 10 items (including ambiguous SKU `TTT-KUR-001M`), 4 invoices marked sent without email, 4 payments and 1 credit note, all dated the seeding day. GST is not configured (no GSTIN), so tax lines are listed as unsupported.
- **A**: seeder, manifest, approval SQL, enrollment path (done). **B**: run the seeder once the seeding token is in Keychain. **C**: approve the named organization, the seeding token, the one-day window. **D**: none.
- **Expansion later** (not authorized now): bills, credit notes, customer payments, items, contacts — each a new approval with its own reviewed rule.

## Shopify — trial 2

- **Environment**: Dev Dashboard development store (free; `shopify store create dev` exists from CLI 4.8). Research app distributed only to the development store; signed callback HMAC verification is existing. Adapter `shopify.research`, API `2026-10`.
- **Scopes**: trial OAuth requests only `read_products, read_orders, read_locations, read_inventory` (new). Binding refuses any connection whose granted scopes exceed these. `read_customers` (protected customer data beyond level 1) and `read_all_orders` (beyond 60 days) are separate reviews. Order reads expose customer fields, so the research app needs protected customer data level 1 declared for dev-store use. *verify* in the Dev Dashboard.
- **Test data**: `npm run research:seed -- apply shopify threadflo-test-textiles.myshopify.com` with a separate seeding app token: 2 locations, 5 products / 10 variants with inventory and supplier-article metafields, 6 orders (`sendReceipt:false`), 5 fulfilments with tracking (one without), a partial refund and a cancellation, all `notify:false`. The seeder refuses any store that is not a development store named Threadflo Test Textiles.
- **First trial**: `shop` (full) and `orders` with `updated_at` window = seeding day.
- **A**: done. **B**: create the store/apps with the owner signed in, or run the CLI after `shopify auth login`. **C**: approve the dev store, the seeding app, and uninstalling it afterwards. **D**: protected customer data review only if moving beyond dev-store level 1.

## Razorpay — trial 3

- **Two different credentials**: test-mode API keys (`rzp_test_…`) are full-access key pairs and are used **only by the seeder**. Research uses partner OAuth with `scope=read_only` and `mode=test`; the adapter rejects `read_write` and the approval binds exactly `read_only`. A key pair is never substituted for the OAuth grant.
- **Partner access**: Technology Partner OAuth test applications are created from the Partner section of the dashboard after partner onboarding. *verify* whether a standard test account can enable it or Razorpay must approve; drafted request in [access requests](access-requests.md#razorpay).
- **Test data**: `apply razorpay orders` creates 6 test orders with receipts `TTT-100x`; the owner pays them in test mode (5 success, TTT-1006 fails); `apply razorpay refunds` refunds TTT-1003 (₹1,299.00) and TTT-1004 (₹999.00). No settlements exist in test mode.
- **First trial**: `payments` for the payment day (exclusive end), then `orders`, `refunds`. Token rotation via `refresh_token`; revocation through the Razorpay dashboard.
- **A**: done. **B**: test-payment links once signed in. **C**: approve the test account and seeding keys. **D**: partner OAuth enablement.

## Shiprocket — trial 4

- **No sandbox is documented**; API calls act on the real account. Orders created without AWB assignment cost nothing; never assign AWB, schedule pickup, generate labels/manifests or recharge the wallet.
- **API user**: Settings → API → Configure → Create an API user, choose modules and buyer-detail visibility (up to 4 users). Module permissions are not introspectable, so the approval requires a recorded broad-credential exception and the reviewed rule admits only login, shipment-identity reads and windowed order/shipment/return lists.
- **Identity**: the adapter derives company ID from one shipment detail; an account with no shipment cannot be verified. Creating orders only (no AWB) may yield no `/shipments` entries. *verify*; if so, identity is blocked until Shiprocket confirms another company-identity mechanism.
- **Test data**: `manifest/seed-plan.json` → `shiprocketOrders` (6 parcels' worth of adhoc orders). Plan only until 4.5 approval.
- **A**: done. **C**: exception, notification check, order creation. **D**: sandbox or written module-scope confirmation.

## Delhivery — trial 5

- **Staging**: Delhivery documents `https://staging-express.delhivery.com` as the staging base (production `https://track.delhivery.com`, same paths). New adapter `delhivery.staging` pins the staging host; production `delhivery` is not admissible in a trial approval.
- **Credential**: staging token, client name and AWBs come from Delhivery. Tracking is limited to the report cohort; an original staging shipment report must be uploaded through the existing report workflow.
- **A**: adapter, rule, approval, request draft. **C**: exception. **D**: staging account, token, AWBs and report.

## Meta Ads — trial 6

- **Sandbox ad account** (one per app) needs no payment method and never delivers, so spend stays zero. Token with `ads_read` is the research credential; Standard Access covers accounts the app admin owns, so App Review and business verification are not needed for the sandbox. *verify*.
- **Coverage**: account identity, currency and time zone, campaigns/ad sets/ads structure. Insights requests are admitted for the exact day but the correct expected result is **zero rows**; delivered metrics and attribution require an account with real activity and are out of scope.
- **Test data**: `seed-plan.json` → `metaSandbox` (2 PAUSED campaigns with UTM tags) created with a separate `ads_management` sandbox token. Plan only until 6.4.
- **A**: done. **B**: app creation with the owner signed in. **C**: approve the sandbox account and seeding token. **D**: none for sandbox.
