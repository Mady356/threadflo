# Provider access requests

Send each from the provider account's registered email. Replace `<…>`. None contains secrets.

## Delhivery

**To**: your Delhivery account manager, or Delhivery One → Help → Raise a ticket (category API / Integration)
**Subject**: Staging (test) API access for read-only tracking integration testing

> Hello Delhivery team,
>
> We are building a read-only integration that retrieves shipment tracking status for our own shipments. Before using production, we want to test against your staging environment (`https://staging-express.delhivery.com`).
>
> Please provide, for our client account `<client name>`:
> 1. A staging B2C account and staging API token.
> 2. Three to five staging waybills (AWBs) we may create or that you issue for testing, and confirmation that staging shipments are never picked up or billed.
> 3. A sample shipment report export (CSV/XLSX) for that staging account, as it would appear in the production dashboard.
> 4. Confirmation of whether the staging token can perform write actions (manifest, pickup, cancellation), and whether a tracking-only token is available.
>
> We will only call the package tracking endpoint (`/api/v1/packages/json/`) for the AWBs you provide. No production shipments will be involved.
>
> Thank you, `<name>`, Threadflo

## Razorpay

**To**: https://razorpay.com/support → Partners, or `<partner manager>`
**Subject**: Technology Partner OAuth (read_only, test mode) for an analytics integration

> Hello Razorpay Partnerships,
>
> We are a technology partner building a read-only reporting integration. We would like to create a test OAuth application under the Partner section and authorize it on our own test-mode merchant account `<merchant ID>`.
>
> Please confirm or enable:
> 1. Technology Partner access for our account, with a test application and redirect URI `<callback URL>`.
> 2. Support for `scope=read_only` with `mode=test` in the token exchange, and that `read_only` grants only GET access to payments, orders and refunds.
> 3. Whether settlement and settlement-reconciliation endpoints are available to a `read_only` grant, and whether test mode returns any settlement data.
> 4. How a merchant revokes the application, and whether refresh tokens rotate on use.
>
> No live mode, money movement or settlement activity is needed.
>
> Thank you, `<name>`, Threadflo

## Shiprocket

**To**: https://support.shiprocket.in → Submit a ticket (API)
**Subject**: Sandbox or read-only API user for integration testing

> Hello Shiprocket team,
>
> We are building a read-only reporting integration for our own account (company ID `<id>`). Please let us know:
> 1. Whether a sandbox or test environment is available where orders are not dispatched.
> 2. Whether an API user can be limited to *view* access for Orders, Shipments and Tracking, with buyer details hidden, and how we can confirm those permissions.
> 3. Whether creating an order via `POST /v1/external/orders/create/adhoc` without assigning an AWB has any charge or sends any buyer notification.
> 4. How the API user's token can be revoked immediately.
>
> We will not assign AWBs, request pickups, generate labels or recharge the wallet during testing.
>
> Thank you, `<name>`, Threadflo

## Zoho, Shopify, Meta

No provider intervention is needed for the first trials. Shopify protected customer data beyond level 1 and Meta Advanced Access (for accounts we do not own) would each need their own review later.

## Broad-credential exceptions — drafts for owner review (not approved)

Shiprocket API-user tokens and Delhivery static tokens cannot be proven read-only. The approval table refuses a Shiprocket or Delhivery trial without an exception reference. Review these only after the provider replies; I will not record either without your explicit approval in chat.

> **SR-EXC-<yyyymmdd>-01 (draft).** For Shiprocket company `<company_id>` (Threadflo Test Textiles, free plan, wallet balance ₹0, buyer notifications off), I accept that the API-user token may be technically able to create orders, assign AWBs or request pickups. Threadflo research may use it only through the reviewed rule: login, one shipment-identity read and order/shipment/return lists for `<day>`. Valid until `<date, at most 7 days>`. I will delete the API user afterwards.

> **DLV-EXC-<yyyymmdd>-01 (draft).** For Delhivery **staging** client `<client>` only, I accept that the staging token may permit manifest or pickup actions on staging. Threadflo research may use it only for tracking the AWBs in the uploaded staging report, at `staging-express.delhivery.com`. Not valid for production. Valid until `<date>`.
