# 01 — Existing system architecture

Audit baseline: `integration/threadflo-unified-v3` at `b38dd7b25c2feb1cca88357579468a9069381047` (PR #53, **still open, not merged** on 30 Nov 2026; `main` is still `12b1b97d`). Application code at `b38dd7b2` is identical to the final tested source `98f365fe`; the five later commits change only `docs/integration/unified-v3/completion/final-results.json`, its README and `scripts/integration/v3-invoice-pages-route.cjs`.

Method: read-only inspection of the source tree, the 207 operational migrations, the 16 research migrations, the deferred branches `codex/source-faithful-migration` (`23c52089`) and `recovery/unified-v3-wip-20261129` (`e3223bed`), and the repository documents named in the brief. The Threadflo Brain lives in Google Drive; this session had no Drive connector, so the repository restatements (`docs/sales-v2/source-authority.md`, `docs/integrations/research/13-limitations-and-decisions.md`) were used. Nothing was run against a hosted database. Claims below cite code, not file names alone; where a claim is an inference it says so.

Status vocabulary: **PROD-ORIENTED** (built and tested for the operational app, still behind the deployment hold), **RESEARCH** (isolated research platform, synthetic or trial-only), **EXPERIMENTAL** (code exists, not accepted), **OBSOLETE**.

## 1. Runtime topology

```
                     ┌──────────────────────── Next.js 15 app (Vercel, region sin1, deployments disabled in vercel.json) ───────────────────────┐
 Browser / PWA  ───► │ app/ (Purchase · Production · Sales · More · Intelligence · /internal/research Explorer)                                 │
                     │ app/api/** 270 route handlers  ──► lib/server/** (service-role Supabase client, 109 files)                              │
                     └───────────┬───────────────────────────────┬───────────────────────────────┬───────────────────────────────────────────────┘
                                 │ supabase-js (service role)     │ pg (research web role + broker) │ OpenAI / Google DocAI (OCR, vision)
                                 ▼                               ▼                                 
                  Operational Supabase Postgres          Research PostgreSQL (schema `research`, separate DB, not hosted anywhere yet)
                  207 migrations, ~300 tables            16 migrations (v17), bytea documents, broker/web/worker/owner roles
                  Storage buckets: threadflo-*-private          ▲
                                 ▲                              │ research.claim_run leases
     ┌───────────────────────────┼───────────────┐             │
     │ Bridge agent (Tauri/Rust) + Bridge desktop │   Research collector + egress proxy (Docker, deploy/research-local, internal network)
     │ (Electron) on merchant PC: Tally XML,      │
     │ printers, sync_jobs leases, research Tally │   Garment/product-photo worker (Node + Python SAM2.1/DINOv2/Qwen2-VL, workers/ai, not deployed)
     └────────────────────────────────────────────┘
     Cloud accounting route app/api/bridge/cloud/worker (Zoho push; needs an external scheduler — none configured)
```

## 2. Subsystem inventory

Each row: what exists → authoritative implementation → status → contracts/deps → tests and limits → category-independent? → provider-independent? → disposition (detail in [02](02-reuse-and-development-matrix.md)).

### 2.1 Authentication and authorization
- **Implemented:** Supabase Auth sessions; `lib/server/auth.ts` (`requireAuth`, `requireRole`, `getCurrentBusiness`); operational actor resolution `lib/server/operational/authz.ts:52` (`requireOperationalActor`) which resolves the user's `businessId`, role and the `business_groups` row by `auth_business_id` **or** `id` (`authz.ts:64-70`). Roles/permissions in `lib/rolePermissions.ts`, `lib/role-access.ts`, `lib/function-access.ts`.
- **Enforcement model (critical):** the operational app reads and writes through the **service-role** client from server code. Most tables `enable row level security` and `revoke all … from anon, authenticated` (e.g. `076_retail_purchase_identity.sql:21-23`). Tenant scope therefore comes from (a) each route resolving the actor and (b) SECURITY DEFINER RPCs that take `p_business`/`p_group` and check membership internally (e.g. `preview_retail_purchase`, `076:38`). RLS is defence-in-depth against direct client access, not the primary tenant boundary.
- **Status:** PROD-ORIENTED. Tests: RLS/tenant isolation suites in the authenticated Supabase group (10/10 on final source per the completion README).
- **Limits:** a route that forgets to scope by actor would not be caught by RLS. A static heuristic over `app/api/**/route.ts` could not confirm an auth call in 183 of 270 files because most delegate to wrappers (`bridgeRoute`, `visionContext`, `executeOperationalMutation`). This is **not** evidence of a hole; it is evidence that no machine-checked route-auth inventory exists (F-026).
- Category-independent: yes. Provider-independent: yes. Disposition: **REUSE AS IS** + add a route-auth inventory check (P0).

### 2.2 Tenant and business configuration
- **Implemented:** `businesses` (`007`), `business_groups` with `auth_business_id`, `company_entities` (legal entity/branch), `inventory_locations`, `business_settings` key/value (`004`), `businesses.business_types text[]` (`018:4`, values `manufacturer|retailer|wholesaler|exporter` in `lib/onboarding/policy.ts:6`).
- **Gaps:** `business_types` is written by onboarding (`lib/server/onboarding.ts:42-49`) and read nowhere else. `feature_flags` table exists and is referenced by no application code. Modules are hard-coded: `components/threadflo/ModuleNavigation.tsx:6-11` always shows Purchase, **Production**, Sales, More.
- **Two tenant keys** (`businesses.id`, `business_groups.id`) coexist; functions take both `p_business` and `p_group` (F-018).
- Category-independent: data model yes, behaviour no (no capability switches). Disposition: **EXTEND** (business capability profile, P2).

### 2.3 Product and item masters
- **Implemented:** `products` (`004`): `title, product_type, category, parent_product_id, supplier_id, barcode, internal_code, metadata` **plus tenant-specific columns `palki_sku` and `advayam_design_ref`** (F-004). Item master/catalogue RPCs `056_item_master_catalogue.sql` (`item_master_read`, `item_master_command`). Business codes in `metadata.business_product_code`, supplier codes in `metadata.supplier_item_code` and `purchase_item_code_map` (`037`). Naming rules `item_naming_*`, colour identities `item_design_colours` (`076:6`), `item_colour_code_aliases` (`063`), tax profiles `item_tax_profiles`.
- **Product identity semantics:** a `products` row is a **design** (catalogue item). "Variants" in the catalogue read are sibling products sharing `parent_product_id` or `metadata.catalogue_family_id` (`056:71-74`). Colour and size live on the stock row (`inventory_units.metadata.pieceColour/pieceSize`) and on receipt partitions (`lib/threadflo/receipt-partitions.ts`), not on a variant entity (F-003).
- Category-independent: partially (generic columns, garment vocabulary in metadata, naming and UI). Disposition: **EXTEND** (first-class variant/SKU), not replace.

### 2.4 Inventory and stock movements
- **Implemented:** `inventory_units` (`004`, aligned in `014`): one row per stock holding with `quantity numeric`, `status in (in_stock, reserved, in_production, in_transit, sold, returned, damaged, written_off, archived)`, `barcode`, `cost_price`, `metadata`. `inventory_movements` (`004`) with typed `movement_type`. Legacy FIFO quantity mutation `apply_stock_delta` (`015`, hardened and service-role-only in `20261124064921_production_stock_security_remediation.sql:18-19`).
- **Two tracking modes already exist, chosen implicitly:**
  - **Serialized piece** = `metadata.physicalIdentityVersion = '1'`, quantity 0/1, barcode `UF-<uuid>`, immutable identity enforced by trigger `guard_retail_piece` and unique index `retail_live_piece_barcode` (`076:24-33`).
  - **Lot/quantity** = any other row (quantity > 1 allowed).
  - Selection at **purchase receipt**: serialized only when the purchase header has `item_identity_version = 3` **and** the unit is `pc/pcs/piece/pieces` (`076`, `transition_purchase_invoice` body, "New garment receipts are serialized"; `countable := physical_identity and unit in …`). Production output decides per line (`lib/production/workspace.ts:827`, `serial?1:destination.quantity`). There is no product- or variant-level tracking configuration (F-002).
  - Read compatibility: `lib/inventory/stock-identity.ts` classifies rows as `legacy_serial | legacy_lot | variant_quantity`, anticipating an `inventory_units.variant_id` column **that no migration creates**.
- Pure stock math and invariants: `lib/inventory/domain.ts` (owned/saleable quantities, 7 documented invariants), tested by `scripts/inventory-integrity-tests.ts`.
- **No batch/lot code, no expiry, no separate accounting vs physical vs available-to-sell quantities** (status partitions only).
- Category-independent: mechanism yes (quantity rows), policy no. Disposition: **EXTEND** ([05](05-product-inventory-generalization.md)).

### 2.5 Purchase and procurement
- **Implemented:** draft purchase documents, invoice OCR/capture, receiving with partitions and holds, returns with exact pieces, supplier credits, payments: tables `purchase_entries`, `purchase_line_items`, `purchase_receiving_*`, `purchase_return*`, `purchase_payments`, `purchase_supplier_credit_*`; core RPC `transition_purchase_invoice` (repeatedly patched; see F-017). Code `lib/threadflo/purchase-*.ts` (≈40 modules), `components/threadflo/purchase*`.
- No purchase orders (procurement intent) table; procurement starts at the supplier invoice. Supplier matching via `purchase_item_code_map` and design candidates (`076:38-75`).
- Status: PROD-ORIENTED, broad suites. Category-independent: mostly; serialization trigger and colour-led matching are garment-shaped. Disposition: **REUSE** for Palki; **DEFER** generalization until Palitu procurement is known (B-questions in [10](10-palitu-business-requirements.md)).

### 2.6 Production and job work
- **Implemented:** production orders/revisions/amendments, job issue/receive slips, worker (karigar) advances, transfers, plan allocations: `production_*`, `job_issue_slips`, `job_receive_records`, `karigars_artisans`; `lib/production/*` (`workspace.ts`, `transfers.ts`). Linked to Sales orders (`sales_order_production_impacts`).
- Strongly Palki-shaped (customer pieces, karigar workers, "Overdue karigar work" insight `lib/intelligence/insights.ts:22-30`). Always visible in navigation.
- Disposition: **REUSE AS IS** for businesses that produce; **make optional** by capability (P2).

### 2.7 Sales and orders
- **Implemented:** in-store **visit** model `sales_visits` + lines/events/receipts/handovers (`027_sales_workspace.sql:3-40`), Sales V2 orders, reservations, advances, invoices, returns, exchanges, store credit, refunds, custody receipts, e-way evidence (`sales_*` ≈ 60 tables). Main command `sales_visit_command`, wrapped by later migrations (e.g. `20261123223154_sales_v2_exact_variant_checkout.sql:7` renames and wraps it).
- **No channel concept, no external order, no shipment.** Payment modes are fixed: `Cash, UPI, Card, Bank transfer, Return credit, Refund` (`068_wholesale_payment_modes.sql:9`).
- Disposition: **REUSE AS IS** for physical retail; online orders **BUILD NEW** as observed external orders first (not by forcing into `sales_visits`).

### 2.8 Payments and refunds
- Operational: `sales_receipts`, `sales_order_advances`, `sales_refund_*`, `purchase_payments`, worker advances. All staff-recorded. No gateway payment, fee, settlement or payout entity.
- Research: Razorpay adapter datasets `orders, payments, refunds, disputes, settlements, settlement_reconciliation, payment_links, qr_codes, invoices, subscriptions` (`lib/research/adapters/razorpay.ts:26-46`).
- Disposition: operational **REUSE**; gateway/settlement **BUILD NEW** (observed layer).

### 2.9 Returns and exchanges
- Operational: `sales_returns`, `sales_return_documents`, `sales_return_resolutions`, `sales_return_financial_allocations`, exchange drafts; purchase returns with exact pieces. Balance-first allocation approved (`docs/sales-v2/source-authority.md`).
- No RTO (return-to-origin) concept, no courier return. Shopify `order_returns` and Shiprocket `returns`/`ndr` exist only in research.

### 2.10 Accounting and financial ledgers
- Operational: `accounting_transactions` (export queue rows, e.g. inserted by purchase posting `076`), `accounting_*` (Zoho, `008`), `bridge_*_outbox` and voucher drafts (Tally via Bridge), GST invoice sequences, reviewed GST (`087`). Bridge financial status `lib/bridge/financial-status.ts`.
- **Direction is Threadflo → accounting** (push). There is no accounting → Threadflo adoption except the deferred source-faithful branch and Bridge shop-master import (`075_bridge_shop_import.sql`, `bridge_shop_links` with `canonical_kind in (customer, supplier, product, location)`).
- Disposition: **REUSE** push paths; reading accounting as evidence comes from Connect (research engine), not these push tables.

### 2.11 Customer and supplier records
- `customers` (Sales), `external_parties` (`003`: `party_type` supplier/manufacturer/…; trigram index), `customer_profile_notes`, retail customer permissions/challenges. Bridge identity review `bridge_source_records` (`058`) with `decision in (pending, linked, excluded)`, `canonical_id`, `reviewed_by` — **the only existing human-reviewed external-identity workflow** (F-011).

### 2.12 Fulfillment and shipment tracking
- Operational: physical handover only (`sales_handovers`, held delivery choice `20261124044756`). **No shipment, AWB, courier, tracking event table** (zero migration matches for `shipment`, `awb`, `courier`, `tracking_number`).
- Research: Shiprocket datasets (orders, shipments, returns, NDR, channels, pickup locations, wallet, statements) and Delhivery `known_awb_tracking` (`lib/research/adapters/shiprocket.ts`, `delhivery.ts:139-141`).
- Disposition: **BUILD NEW** (observed shipments) on research ingestion.

### 2.13 Bridge (desktop, native agent, cloud worker)
- `bridge-agent/` (Tauri/Rust, 28 tests), `bridge-desktop/` (Electron renderer, IPC, device DB), server `lib/bridge/**` (≈12.8k lines), routes `app/api/bridge/**`. Tables `bridge_devices`, `bridge_pairing_codes`, `erp_connections`, `sync_jobs` (lease: `claimed_by_device_id, lease_expires_at, attempt_count`), `erp_mappings`, print jobs, shop import, receipt evidence. Tally research reads go through the same device with read-only intents bound to tenant/business/device/company/credential version (#51).
- Cloud accounting worker `app/api/bridge/cloud/worker/route.ts`: bearer-protected GET, `maxDuration 300`, drains 5 items. **No scheduler is configured** (`vercel.json` has no `crons`) (F-019).
- Status: PROD-ORIENTED locally; Windows installer, installed restart/pairing and physical printers unverified.

### 2.14 External integrations (operational)
Four independent stores, each with its own crypto key and status model (F-009):

| Store | Migration | Provider | Credential | Key env |
|---|---|---|---|---|
| `accounting_connections` (+ `accounting_entity_links`, `accounting_sync_*`, `accounting_webhook_events`) | `008` | Zoho Books (`provider in ('zoho_books')`) | `encrypted_refresh_token`, `access_token_ciphertext` | `ZOHO_TOKEN_ENCRYPTION_KEY` |
| `erp_connections` + `sync_jobs` + `erp_mappings` | `053` | Tally via Bridge | `secret_ciphertext` | `BRIDGE_SECRET_ENCRYPTION_KEY` |
| `meta_ads_connections` (PK `business_id`, one ad account per business) | `20261130020000` | Meta Ads | `token_ciphertext` `v1:` | `META_TOKEN_ENCRYPTION_KEY` |
| `comms_connections` | `055` | WhatsApp/communications | — | — |

Merchant Meta is release-gated (`lib/integrations/meta-ads/availability.ts:2` `merchantMetaAdsReleased = false`; page `app/more/integrations/meta-ads/page.tsx:10` 404s). Meta status reads Graph live in the request (`meta.ts:149-170`); nothing is persisted.

### 2.15 Research integration platform
See [03](03-unified-integration-architecture.md). `lib/research/**` (≈9.7k lines), separate PostgreSQL schema `research` (migrations `lib/research/migrations/001–017`), adapter contract v1 `lib/research/contract.ts`, leased worker `engine.ts:154`, fenced checkpoints `engine.ts:447-470`, immutable versions/observations, bytea documents, broker-verified identity (`23-final-security-review.md`), Explorer at `/internal/research`. Seven provider families + synthetic simulators (`adapters/index.ts`). Status: RESEARCH, synthetic + three owner-approved disposable trials (Zoho US, Shopify dev store, Meta sandbox seeding only). Live mode disabled.

### 2.16 Vision and product intelligence
See [06](06-vision-generalization.md). `lib/vision/**` (capture sessions, region specialists, motif identities/gallery, evaluation, attribute promotion), `lib/visual-decomposition/**`, `lib/server/garment-*.ts`, `workers/ai` (SAM 2.1 Tiny, DINOv2 ViT-S/14, Qwen2-VL-2B), pgvector `visual_embeddings` (`016:62-69`). Saree assumptions are enforced in **database CHECK constraints** (`105_vision_capture_sessions.sql:34,95`; `107_vision_region_specialist_evidence.sql:14`). Phase 7: **controlled pilot NO-GO; real-garment evaluation NOT RUN** (`docs/vision/PHASE7_REAL_GARMENT_VALIDATION.md:7,110`). OCR/vision also calls OpenAI (`lib/server/ocr-service.ts`, `vision-provider.ts`, env `OPENAI_*`) and Google Document AI.

### 2.17 Analytics and reporting (Intelligence)
`lib/intelligence/reports.ts:9-52` — eight deterministic report kinds (unsold, sales, payments, stock, jobs, suppliers, purchases, slow); `insights.ts` — six rules (jobs-overdue, unsold-stock, slow-movers, customer-balances, supplier-quality, return-rate), each a saved report definition plus a documented condition; `capabilities.ts` — read/propose/apply capability registry with run limits; Ask with model suggestions labelled unverified (`ask.ts:59`). Sources are operational tables only. Living Map (`lib/living-map/*`) maps code/telemetry evidence. Disposition: **EXTEND** with observed external datasets.

### 2.18 Background workers
Three separate lease implementations: research `research.claim_run` (`engine.ts:161`), Bridge `sync_jobs` (`053`), garment worker leases (`scripts/garment-worker.ts`, `THREADFLO_GARMENT_LEASE_SECONDS`). Plus the cloud accounting route and the GitHub Actions observability retention cron (`.github/workflows/observability-retention.yml:8-9`). No shared job framework — acceptable; see [09](09-infrastructure-and-costs.md).

### 2.19 Storage
Supabase Storage private buckets (`threadflo-production-private`, `threadflo-sales-private`, `satvaseekr-evidence`), `capture_assets`, `media_assets`. Research documents as `bytea` in the research DB with a 25 MB cap (`13-limitations-and-decisions.md`).

### 2.20 Observability
`lib/observability/*` (issues, friction, operators, PostHog client `posthog.ts`), tables `ops_events`, `ops_errors`, `ops_issue_signals`, `support_issues`, research `audit_events`. Route instrumentation `instrumentRoute` (`lib/server/performance`). Request-log redaction for research/Meta OAuth callbacks in Next config; hosted proxy/APM redaction unverified.

### 2.21 Deployment infrastructure
`vercel.json`: region `sin1`, `git.deploymentEnabled` false for `main` and all integration branches (deployment hold). Supabase project(s) not provisioned by this repo. Research: `deploy/research-local/{Dockerfile,compose.yaml}` (internal networks, egress proxy, live disabled). Vision: `workers/ai/Dockerfile` (container build unverified). Hosted CI: **blocked by GitHub billing** (completion README "Hosted CI").

## 3. Cross-cutting architectural observations

1. **Migration-by-string-patching.** 64 migrations read an installed function body with `pg_get_functiondef` and `replace()` an anchor string (e.g. `076` patches `apply_stock_delta` and `transition_purchase_invoice`; `20261124044756` patches `sales_v2` delivery). It is guarded (anchors must match once) but makes the effective body of core RPCs reconstructable only by replaying all migrations, and makes generalization of purchase/sales RPCs expensive. Generalization work must snapshot the effective bodies first (F-017).
2. **JSONB-as-schema.** Identity, colour, size, condition, ownership and serialization flags live in `inventory_units.metadata`. Fast for Palki, but these become first-class concepts for other categories.
3. **Push-only accounting, read-only research.** No component today turns external data into operational truth except the deferred source-faithful branch. That is a strength: Palitu's first pilot can be delivered without any operational adoption.
4. **Strong evidence culture.** Idempotency keys (`operational_idempotency_keys`), immutable events, replay tests and fenced leases exist across modules and should be the template for Connect.
