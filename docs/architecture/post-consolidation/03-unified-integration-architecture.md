# 03 — Unified integration architecture (Threadflo Connect)

## 1. What exists today

### 1.1 The research platform is the integration foundation

| Concern | Implementation | Evidence | Reusable commercially? |
|---|---|---|---|
| Adapter contract & registration | `ResearchAdapter`, `AdapterManifest`, `validateAdapter` (declared capabilities must match implemented methods); one-line registration | `lib/research/contract.ts:56-101,214-234,277-319`; `adapters/index.ts` | **Yes, as is.** Rename the module, not the contract. |
| Dataset manifests | identity scope, pagination, history, incremental kind, deletion semantics, list completeness, consistency, documents | `contract.ts:19-36` | Yes. Add a business-capability tag (below). |
| Endpoint allowlist / egress | exact host + path template + query names; POST only for auth or `assertReadOnly`; DNS pinning in production transport; egress proxy with empty destination set | `contract.ts:38-54`, `lib/research/http.ts`, `egress-proxy.ts`, `deploy/research-local/compose.yaml` | Yes. Mandatory for merchant pilots. |
| OAuth & account selection | one-use typed state, sealed PKCE, Shopify HMAC + shop binding, Zoho data-centre callback, account identity from authenticated provider calls only, two-stage (identity → collection) grants | `oauth-callback.ts`, research migrations `005`, `013`, `015`; `22-oauth-security-hardening.md` | Yes. |
| Credential custody | envelopes sealed to the worker key; web holds a public key only; `rekey` rotation; refresh under reservation with epoch fencing | `15-credential-isolation.md`, `refresh.ts`, migration `010` | Yes — **stronger than the operational stores** (F-010). |
| Collection queue, leases, heartbeats | `research.claim_run`, `lease_expires_at`, `heartbeat_at`, release-on-stop, deferred `pending` pages | `engine.ts:113-180,447-470,537-550` | Yes. |
| Checkpoints & recovery | per-page checkpoint `(cursor_in, cursor_out, cursor_hash, page_number, page_hash)` in the same transaction as data; `retryRun` resumes | `engine.ts:92-110,460-470` | Yes. |
| Historical / incremental / range | `CollectionMode full|incremental|range`, `syncToken` high-water mark | `contract.ts:17,164-197` | Yes; per-provider incremental support varies (Shopify: several datasets are "repeat full scans", `shopify.ts:336`). |
| Original record preservation & versioning | `source_records` → immutable `record_versions` → `record_observations`; absence is an observation, not deletion | migrations `001`, `006`; `06-completeness-and-versioning.md` | Yes. This is Layer 1 of [04](04-canonical-data-and-source-authority.md). |
| Provenance | observation provenance, provider evidence boundary, source-native identifier hints, `omitted_signed_links` | migrations `006`, `008`; first-trial fix for Zoho `invoice_url` | Yes. |
| Documents | exact bytes + checksum, `bytea`, 25 MB cap | `contract.ts:199-206`, migration `001` | Yes for pilots; object storage later. |
| Sensitive data | `sensitivePaths`, pattern masking, scope-checked reveal, audited disclosure | `sensitive.ts`, migration `009` | Yes. |
| Comparison | snapshot-isolated two-dataset field comparison, ≤250k records/side, in-process | `compare.ts`; `13-…` | **Research only.** Not an identity engine. |
| Experiments | Tally/Zoho E01–E10 read-only over last complete full scan | `lib/research/experiments/tally-zoho.ts` | Pattern reusable for evidence-backed metrics. |
| Local connector (Tally) | async Bridge read tasks bound to tenant/business/device/company/credential version; requires `research.tenants.operational_business_id` | `local-connectors.ts:36-45`, `hosts/tally-bridge-*.ts` | Yes. Note: doc 13 says `operational_business_id` is unused — **stale**; it is now required for Tally (F-025). |
| Webhooks | **none** in the research platform | `grep -ri webhook lib/research` → no hits | Build later (P2). |
| Synthetic providers & fixtures | `simulators/*`, synthetic storefront/ledger/Shiprocket/Delhivery, disabled in production unless `RESEARCH_ENABLE_SYNTHETIC=1` | `adapters/index.ts` | Yes — keep as the contract test harness. |
| Local research env | `npm run research:local-env`, Keychain secrets, internal Docker networks, live mode pinned `disabled` | completion README §PR #52 | Yes, as the pilot staging template. |

### 1.2 Provider coverage relevant to Palitu

| Provider | Adapter version | Auth / read-only credential | Datasets (abridged) | Known gaps |
|---|---|---|---|---|
| Shopify | 0.2.0 | OAuth2, read-only scopes **yes** | shop, locations, products, variants, collections, inventory (named quantities `on_hand, available, committed, reserved, incoming, damaged, safety_stock, quality_control`, `unitCost`), transfers, orders (transactions with `paymentId`, `gateway`; `customerJourneySummary` with UTM), order_returns, order_fulfillments, fulfillment_orders, customers, drafts, discounts | `@include` customer query not validated on live schema; `documents: false` → **product images are URLs only, bytes not preserved** (`shopify.ts:353`); no webhooks; transactions/fulfillments arrays capped without cursors (`shopify.ts:359`) |
| Razorpay | 0.2.0 | OAuth2 (partner), read-only **yes** | orders (`receipt`), payments, refunds, disputes, settlements, settlement_reconciliation, payment_links, qr_codes, invoices, subscriptions | Partner access not yet granted (completion README) |
| Shiprocket | 0.2.0 | token (API user JWT ~10 days), read-only **unknown** | orders, shipments (`awb_code`), returns, NDR, channels, pickup locations, wallet, statements | Statement API is a balance row; COD remittance/UTR, freight invoices need authorized exports (`shiprocket.ts:179`) |
| Delhivery | 0.2.0 | static token, read-only **no** — allowlist is the only guard | `known_awb_tracking` by report-authorized AWB cohorts | Access pending; cannot enumerate shipments |
| Tally Prime | 0.2.0 | local device via Bridge | company, groups, ledgers, items, godowns, units, stock groups/categories, voucher types, cost centres, vouchers | Requires installed Bridge on the merchant PC |
| Zoho Books | 0.1.1 | OAuth2 read-only | 20 datasets incl. invoices, bills, items, contacts, payments, journals, bank transactions | Not assumed for Palitu |
| Meta Ads | 0.1.0 | token, read-only **unknown** | ad account, campaigns, adsets, ads, creatives, images, videos, pixels, activities; daily insights at account/campaign/adset/ad level (`meta-ads.ts:71-74`; async insights jobs excluded as POST) | `business` field needs `business_management` (open risk); sandbox needs `ads_management` (refused) |

### 1.3 Operational integration stores (parallel, not unified)
See [01 §2.14](01-existing-system-architecture.md). Zoho push (`accounting_connections`), Tally push via Bridge (`erp_connections`/`sync_jobs`), Meta live reads (`meta_ads_connections`). These are **write/push or live-read** paths and must stay separate in purpose from evidence collection. They duplicate credential handling with weaker custody (F-010).

## 2. Target architecture

### 2.1 Principles
1. **One collection engine, one contract.** The research engine becomes the Connect engine. No second adapter framework.
2. **Separate deployments, shared code.** Research (exploratory, researcher-granted) and Connect (merchant-consented, operator-limited) run the same library and migrations as **two databases with separate roles and keys**. Isolation between research and merchant data stays mandatory; code duplication is not.
3. **Capabilities, not provider names, drive business logic.** Adapters declare which business capabilities each dataset supplies. Downstream normalizers subscribe to capabilities.
4. **Evidence before truth.** Connect writes only Layers 1–3 (originals, normalized provider records, external identities). Canonical/adoption layers live in the operational database and are written by explicit projection with authority checks ([04](04-canonical-data-and-source-authority.md)).
5. **Read-only first.** No provider writes from Connect. Operational push paths (Zoho, Tally vouchers) stay where they are, gated by authority.

### 2.2 Components

```
             Merchant consent + connection UI (operational app, More → Connections)
                              │  creates consent record, starts OAuth via Connect broker
                              ▼
 ┌──────────────── Connect deployment (same code as research) ─────────────────┐
 │ connect DB (schema `research`, renamed later if desired)                     │
 │  tenants ⇄ operational business_id (1:1, required)                           │
 │  connections · datasets · import_runs · checkpoints · source_records ·       │
 │  record_versions · observations · documents · audit                          │
 │ + NEW: capability_bindings, sync_schedules, normalized_records (Layer 2)     │
 │ Worker(s): claim_run → adapter.fetchPage → checkpoint → normalizer           │
 │ Egress proxy: per-tenant approved provider hosts only                        │
 └────────────────────────────────────┬─────────────────────────────────────────┘
                                      │ projection worker (pull, idempotent, versioned)
                                      ▼
 Operational Supabase: external_identities · observed_* entities · entity_links · authority_policies
                       → Intelligence reports (derived) → (later) operational adoption with approval
```

### 2.3 Capability model

Add to `DatasetDescriptor` (contract v1 → v1.1, additive):

```ts
capabilities?: Array<{
  capability: "commerce.orders" | "commerce.catalog" | "commerce.customers" | "inventory.levels"
            | "payments.transactions" | "payments.settlements" | "payments.refunds"
            | "fulfillment.shipments" | "logistics.tracking" | "logistics.cod_remittance"
            | "accounting.vouchers" | "accounting.ledgers" | "accounting.items"
            | "marketing.campaigns" | "marketing.spend" | "procurement.bills" | "production.jobs";
  role: "primary" | "supplementary";      // e.g. Shopify orders primary for commerce.orders
  normalizer: string;                       // e.g. "shopify.order@1"
}>;
```

Downstream code asks "which connections of this tenant supply `fulfillment.shipments`?" — never "is Shiprocket connected?".

**Zero / one / overlapping / unsupported providers:**
- *Zero providers:* Operations-only business; Intelligence runs on operational tables (today's behaviour). Manual and file uploads use the existing `file-upload` adapter (CSV/XLSX/ZIP, `lib/research/files/*`) bound to a capability with a declared column mapping.
- *One provider:* capability coverage report lists what is supplied and what is missing; reports that need missing capabilities are shown as unavailable with the reason, never estimated silently.
- *Overlapping providers:* two connections may supply the same capability (Shopify fulfillments and Shiprocket shipments). Both are retained; [04](04-canonical-data-and-source-authority.md) authority policy chooses per field/operation.
- *Unsupported provider:* file adapter with a capability mapping template; request logged as a provider demand signal. No bespoke code.

### 2.4 Synchronization model

| Mode | Mechanism | Pilot? |
|---|---|---|
| Historical backfill | `range` runs in monthly windows, oldest→newest, low priority queue, per-provider rate limit | **P1** |
| Incremental | `incremental` with `syncToken`; where unsupported, scheduled full scans of bounded windows (e.g. last 60 days of orders) and rely on version dedup | **P1** |
| Scheduled polling | NEW `sync_schedules(connection, dataset, cadence, window, next_at)`; a scheduler enqueues runs; one active run per (connection, dataset) | **P1** |
| Manual refresh | existing `enqueueRun` from UI, rate-limited | **P1** |
| Local Bridge sync | existing async local tasks; schedule runs only while the device heartbeats | P1 if Palitu uses Tally on a PC |
| Webhook-triggered | ingress verifies HMAC, stores a receipt, enqueues a `single` run (`RunMode "single"`, `engine.ts:22`) — never trusts webhook body as data | **P2** (polling suffices for pilot volumes) |
| Reconciliation jobs | periodic re-scan of recent windows to catch missed updates/out-of-order changes | P1 (cheap: weekly 90-day window) |
| Replay & recovery | `retryRun` from checkpoint; projections are idempotent on `(record_version_id, normalizer_version)` | P1 |

Duplicate and out-of-order events are already handled at Layer 1 (version dedup by content, `sourceUpdatedAt` ordering, `13-…` "Out-of-order detection"). Projection must be keyed by version id so replay is idempotent.

### 2.5 Credential consolidation

Move operational Meta and Zoho **read** credentials into Connect custody. Keep operational **write** credentials (Zoho push, Tally Bridge) where they are for now, but:
- replace `keyFromEnv` passphrase→SHA-256 derivation with required 32-byte keys and a key id in the ciphertext prefix (`v2:<kid>:…`) to allow rotation (`lib/integrations/accounting/crypto.ts:7-21`);
- one rotation runbook for all three keys.

Decision D-04 in [13](13-founder-decision-register.md).

## 3. Transition plan (research → Connect) without duplication

1. **Freeze contract v1; publish v1.1 additive** (capabilities, normalizer ids). Registration keeps validating.
2. **Tenant binding:** require `research.tenants.operational_business_id` for every Connect tenant (already required for Tally). One tenant per business.
3. **Consent record:** Connect-side `merchant_consents(tenant, provider, capabilities, datasets, history_window, retention, purpose, cross_tenant_use=false, granted_by, granted_at, expires_at, revoked_at)` — extends the existing live/trial approval tables (`015`, `017`) rather than replacing them. Worker transport already rechecks "finite current tenant consent and retention" (`23-final-security-review.md`); wire it to this record.
4. **Scheduler:** `sync_schedules` + a tiny loop in the existing worker process (no new service).
5. **Normalizers (Layer 2):** pure functions `(native payload, provenance) → normalized record` per `(provider, objectType, version)`, stored in `normalized_records` with `source_version_id`. Tested with the existing simulators.
6. **Projection worker:** same process; reads new normalized records, upserts operational `external_identities` and `observed_*` rows with the service role through narrow SECURITY DEFINER functions.
7. **Operator access:** Explorer stays for founder/operator debugging with `sensitive`/`export` scopes off by default; merchants never see the Explorer.

## 4. Where isolation must remain mandatory
- Research DB and Connect DB: separate instances (or at minimum separate databases with no shared roles) and separate worker keys.
- Worker host: no inbound access; egress only through the proxy allowlist.
- Web tier never decrypts provider credentials (research rule; extend to Connect).
- Cross-tenant: no query, model training or benchmark crosses tenants without a separate, explicit, recorded consent (D-08).
- Operational DB never receives raw provider payloads with personal data beyond what normalized entities require.
