# 04 — Canonical business data and source authority

## 1. Layer model and current state

| # | Layer | Exists? | Where | Gap |
|---|---|---|---|---|
| 1 | Original provider records and files | **Yes (research)** | `research.source_records`, `record_versions`, `record_observations`, `documents` (research migrations `001`, `006`, `008`) | Not deployed for merchants; Shopify images not stored as bytes |
| 2 | Normalized provider-specific records | **No** | Adapters store native payloads; experiments parse ad hoc (`experiments/tally-zoho.ts`) | Build versioned normalizers per (provider, objectType) |
| 3 | External identity mappings | **Fragmented** | `legacy_links` (`004`), `accounting_entity_links` (`008`), `erp_mappings` (`053`), `bridge_source_records` with `pending/linked/excluded` review (`058`), `bridge_shop_links` (`075`), `purchase_item_code_map` (`037`), `item_colour_code_aliases` (`063`) | One `external_identities` table; keep the old ones as compatible sources |
| 4 | Canonical business entities | **Partly (operational, Palki-native)** | `products`, `inventory_units`, `external_parties`, `customers`, `purchase_*`, `sales_*`, `production_*` | No external orders, shipments, gateway payments, settlements, ad performance, expenses |
| 5 | Relationships between entities | **Partly, implicit** | FKs inside operational modules; Sales↔Production links | No cross-source link with evidence/confidence |
| 6 | Authority and conflict resolution | **No (only implicit rules)** | BRG-001–007 restated in `docs/sales-v2/source-authority.md`; enrollment gate on the deferred branch | Build `authority_policies` |
| 7 | Operational adoption | **Deferred** | `codex/source-faithful-migration` / `recovery/unified-v3-wip-20261129` | Activate only after Layers 5–6 and founder policy |
| 8 | Derived metrics and intelligence | **Yes (operational only)** | `lib/intelligence/reports.ts`, `insights.ts` | Extend to observed entities with fact/derived/estimate labels |

## 2. Layer 2 — normalized provider records

`normalized_records(id, tenant, connection, source_version_id, provider, object_type, normalizer, normalizer_version, kind, payload jsonb, external_keys jsonb, occurred_at, money jsonb, created_at)`; unique on `(source_version_id, normalizer, normalizer_version)`.

Rules:
- Pure, deterministic functions; re-runnable; never lose fields — unmapped provider fields stay in the native payload referenced by `source_version_id`.
- Money as `{amount_minor, currency, basis: "gross"|"net"|"fee"|"tax"}`; never coerce provider semantics (Shopify `totalPriceSet` vs Razorpay `amount` in paise vs Tally signed voucher amounts).
- `external_keys` lists every identifier the record exposes for matching (`shopify.order.id`, `shopify.order.name`, `shiprocket.channel_order_id`, `awb`, `razorpay.order.receipt`, `razorpay.payment.id`, …), each tagged with its source path. Adapters already declare `identifierSemantics` (`contract.ts:99`).

Do **not** force semantically different records into one schema. A Tally sales voucher, a Shopify order and a Razorpay payment are different kinds; they meet only through links.

## 3. Layer 3–4 — identities and canonical entities

### 3.1 External identities

```
external_identities(
  id, business_id, provider, connection_id, object_type, external_id, scope,   -- scope: account/dataset/parent per DatasetDescriptor.identity.scope
  canonical_kind, canonical_id null, status: unlinked|linked|excluded|superseded,
  link_basis: deterministic|reviewed|imported_legacy, evidence jsonb, decided_by, decided_at,
  unique(business_id, provider, connection_id, object_type, external_id))
```
Backfill views map the seven legacy tables into this shape read-only; migrating their writers is P2.

### 3.2 Canonical entity contracts (proposed)

Minimal, additive, in the operational DB. "Observed" means "known from a source, not adopted into operational stock or ledgers".

| Entity | Contract (key fields) | Existing anchor | Notes |
|---|---|---|---|
| Business, location | `businesses`, `company_entities`, `inventory_locations` + `location_kind` (store, warehouse, 3PL, courier hub, virtual) | yes | Shopify/Tally locations link via `external_identities` |
| Product / design | `products` | yes | Shopify product ↔ design |
| Variant | NEW `product_variants(id, product_id, option_values jsonb, sku, barcode, tracking_mode, status)` | `stock-identity.ts` anticipates `variant_id` | See [05](05-product-inventory-generalization.md) |
| SKU | `product_variants.sku` unique per business when present; duplicates flagged, not merged | — | |
| Physical unit / lot | `inventory_units` (+ nullable `variant_id`, `lot_code`) | yes | Serialized guarantees unchanged |
| Customer / supplier | `customers`, `external_parties` | yes | No PII copied beyond what reports need |
| Observed order | `observed_orders(id, business_id, source_identity_id, channel, order_ref, placed_at, status, currency, gross, discounts, tax, shipping_charged, payment_mode: prepaid|cod|mixed|unknown, customer_ref_hash, lines jsonb)` + `observed_order_lines(variant_ref, sku, qty, unit_price, …)` | none | Not a `sales_visit`; may later be adopted |
| Observed payment | `observed_payments(kind: capture|refund|chargeback, gateway, gateway_payment_id, order_ref_candidates, amount, fee, tax_on_fee, status, captured_at)` | none | |
| Observed settlement | `observed_settlements(gateway, settlement_id, utr, amount, fees, tax, adjustments, settled_at)` + line allocations from `settlement_reconciliation` | none | |
| Observed shipment | `observed_shipments(aggregator, courier, awb, channel_order_ref, status, pickup_at, delivered_at, rto_at, freight_charged, cod_amount, cod_remitted_at, weight)` + `observed_tracking_events` | none | Shiprocket and Delhivery both feed it |
| Observed return | `observed_returns(kind: customer_return|rto|exchange, order_ref, lines, reason, refund_ref, received_at)` | partial (`sales_returns`) | |
| Accounting entry | `observed_vouchers(source, voucher_type, number, date, party, amount, ledger_lines jsonb)` | Tally/Zoho research only | Push-side tables unchanged |
| Advertising | `observed_ad_daily(platform, account, campaign_id, adset_id, ad_id, date, spend, impressions, clicks, reported_conversions, reported_value, attribution_setting)` | live reads only | Store the platform's own attribution setting; never re-attribute silently |
| Operational expense | `observed_expenses(source, category, amount, date, counterparty)` (Tally/Zoho/manual) | none | Needed for contribution margin |

## 4. Layer 5 — identity resolution

`entity_links(id, business_id, left_kind, left_id, right_kind, right_id, relation, status, method, rule_id, rule_version, confidence, evidence jsonb, decided_by, decided_at, superseded_by)`

- `relation`: `same_as` (same thing in two systems), `fulfils`, `pays_for`, `settles`, `tracks`, `returns`, `invoices`.
- `status`: `verified` (deterministic rule or human), `candidate` (probabilistic, never used for financial totals), `conflict` (two verified links disagree), `rejected`.
- `method`: `deterministic_key`, `human_review`, `probabilistic`, `imported_legacy`.
- **Probabilistic matches never become `verified` without a human decision.** Reports state how many records rely on candidates and exclude them from money totals by default.

### 4.1 Rules for the named examples (hypotheses to verify on Palitu data)

| Pair | Deterministic key candidates | Fallback | Cardinality |
|---|---|---|---|
| Shopify order ↔ Shiprocket shipment | Shiprocket `channel_order_id` = Shopify order id or name (depends on Shiprocket channel config — **verify**) | same customer phone hash + date window + amount → candidate | 1 order : N shipments (splits, reships) |
| Delhivery tracking ↔ Shiprocket shipment | `awb` equality (Shiprocket `awb_code`) | — | 1 : 1 per AWB; AWB reuse across years must be scoped by date |
| Razorpay payment ↔ Shopify order | Shopify transaction `paymentId`/gateway reference vs Razorpay `payment.id`; Razorpay `order.receipt`/`notes` vs Shopify order name (**depends on the Shopify–Razorpay app; verify**) | amount + timestamp ± minutes → candidate | 1 order : N payments (partial, retries); refunds as separate payments |
| Tally invoice ↔ external sale | voucher number/narration containing Shopify order name, if Palitu books per order | daily summary vouchers → aggregate link `invoices` to a set of orders, no per-order link | N:1 or 1:N |
| Product/SKU mismatch | Shopify variant `sku`/`barcode` ↔ Tally item name/alias ↔ Shiprocket SKU | normalized name similarity → candidate; duplicates → conflict queue | — |

Every rule has an id and version stored on the link; rule changes re-evaluate candidates, never silently rewrite verified links.

## 5. Layer 6 — source authority

Authority is a **policy table**, not a provider attribute.

```
authority_policies(
  id, business_id, scope: {capability, entity_kind, field?, operation?, location_id?, product_id?, channel?},
  kind: record_creation | field_value | identity | state_transition | mutation | financial_value | inventory_quantity | derived_metric,
  authority: provider:<id>/connection:<id> | threadflo | manual | unknown | competing,
  precedence int, effective_from, effective_to, approved_by, approved_at, evidence, note)
```

Semantics:
- **Unknown** is the default. Unknown authority permits *display* with provenance; it forbids adoption and any write that depends on the value.
- **Competing** keeps all values with provenance; reports show the range or pick per a stated precedence; conflicts enter a review queue.
- **Manual approval** is a policy outcome: a change is staged as a proposal (reuse `intelligence_proposals` pattern / `owner_decisions`) and applied only after approval.
- **Changes over time** are rows with `effective_from/to`; historical metrics are computed with the policy in force at the time, and the policy id is recorded on derived results.
- **Unsafe writes are blocked in SQL**: adoption functions call `authority_for(...)` and raise if the result is unknown/competing for the operation (pattern exists in the deferred branch's `bridge_require_migration`).

### 5.1 Inventory quantity kinds (not contradictions)

| Quantity | Typical source | Model |
|---|---|---|
| Physical stock | Threadflo units (Palki) or warehouse count | `inventory_units` status `in_stock+reserved` |
| Accounting stock | Tally/Zoho closing stock | `observed_vouchers` / stock summary |
| Available-to-sell | Shopify `available` | `observed_inventory_levels(name='available')` |
| Reserved | Shopify `committed`/`reserved`; Threadflo `reserved` | both kept |
| In-transit | Shopify `incoming`; Threadflo `in_transit`; shipments in flight | both kept |
| Damaged | Shopify `damaged`; Threadflo `damaged` | both kept |
| Reported inventory | any external snapshot | `observed_inventory_levels` with `as_of` |

Shopify already returns all named quantities (`lib/research/adapters/shopify.ts:22`). Store `observed_inventory_levels(variant_ref, location_ref, name, quantity, as_of, source_version_id)` and compare kinds, never subtract unlike kinds.

## 6. Layer 7 — historical adoption (deferred branch review)

Source: `recovery/unified-v3-wip-20261129` (`e3223bed`), which resolves the 10 conflicts of `codex/source-faithful-migration` (`23c52089`) and renumbers its seven migrations to `20261130060401`–`…407`.

| Aspect | Finding | Reuse? |
|---|---|---|
| Migrations | 7 files, ≈1.5k SQL lines in the combined set; 50 functions, **37 SECURITY DEFINER** (local count; the README's "35" predates renumbering) | After authority policy |
| Grants | Executes revoked from `public, anon, authenticated` and granted to `service_role` via `execute format('revoke … %s', f.signature)` loops over `pg_proc` at the end of each file (e.g. `20261130060401_source_faithful_handover.sql`, `…060407_migration_read_checks_and_receipt_prices.sql` on `e3223bed`). No grant to client roles found. Per-function review still due because loop selection is by name pattern | Yes, with a generated grant manifest test |
| Enrollment gate | `bridge_migration_enrollments` (revoked even from `service_role`), `bridge_migration_enabled(p_business)`, trigger `migration_enrollment` on 18 migration tables via `bridge_guard_migration_write` | **Yes — becomes the per-business adoption switch**, default off |
| Stock adoption | Opening activation inserts/updates `inventory_units` (14 statements) and `inventory_movements` (5) inside SECURITY DEFINER functions; the gate protects migration tables, **not** `inventory_units` directly | Reuse only behind `authority_for(inventory_quantity)=…` |
| Opening financial balances | `verified_opening_position`, opening continuations, advance applications | After financial authority decision (D-06) |
| Financial triggers | Triggers on `sales_visits.paid` and `purchase_payments` inserts (README "Integration risks" 3) couple adoption into hot write paths | **Refactor** to explicit calls or keep behind gate with tests |
| Function conflicts | `create or replace` of `retail_stock_rows`, `party_account_read`, `bridge_historical_verified` — V3 later redefines the first two; a fresh install silently drops one version | **Must rebase onto V3 bodies** |
| Ordering | Renumbered after V3 (fixed on recovery branch); original timestamps sorted before 79 later migrations | Use recovery numbering |
| Reversibility/audit | Immutable evidence tables with guard triggers (`bridge_immutable_*`); forward-correction function `bridge_record_historical_correction` | Good; no down-migrations (consistent with repo) |

**Recommendation:** keep it unmerged. After D-05/D-06, open a PR from the recovery branch that (1) rebases the three redefined functions onto V3, (2) replaces the two hot-path triggers or proves them inert when not enrolled, (3) wires adoption through `authority_for`, (4) adds a grant-manifest test, (5) reruns its 145 PostgreSQL assertions and three browser flows. It is Palki/Tally-shaped (opening stock and balances from Tally) and **not needed for the Palitu pilot**.
