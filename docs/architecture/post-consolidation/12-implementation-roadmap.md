# 12 — Implementation roadmap

Base for all work: the merged PR #53 (or `integration/threadflo-unified-v3` if merge is still pending — rebase later). One contract-owning workstream lands first in each phase; parallel agents only consume frozen contracts.

## Phase 0 — Gates and contracts (P0). Can start now; no external dependency.

| WS | Scope | Contracts / deliverables | Acceptance | Tests | Parallel? |
|---|---|---|---|---|---|
| WS0.1 Security hygiene | Zoho clean-up (owner); route-auth inventory script in `scripts/` run in CI; crypto hardening (`v2:<kid>` format, 32-byte keys required, re-encrypt command) | `scripts/route-auth-inventory.ts`, `lib/integrations/accounting/crypto.ts` v2 | Every route classified; decrypt v1+v2; rotation dry-run | unit + inventory snapshot | Yes |
| WS0.2 Consent & retention | `merchant_consents` + retention defaults in research migrations (018+) extending `015/017`; worker checks consent | migration 018; doc | Worker refuses expired/absent consent (adversarial suite) | research acceptance + new cases | Yes |
| WS0.3 Contract v1.1 | Dataset `capabilities[]`, normalizer ids; registration validation | `contract.ts` additive | All adapters register; old manifests still valid | contract tests | **Owner of contract — first** |
| WS0.4 Canonical schema RFC | Finalize `external_identities`, `entity_links`, `authority_policies`, `observed_*` DDL from [04](04-canonical-data-and-source-authority.md) | reviewed RFC + DDL draft (not applied) | Founder approval D-05 | — | After WS0.3 |

## Phase 1 — Read-only Palitu pilot (P1). Needs D-01, D-02, D-03, D-08 approved; G2 for sandbox, G3 for Palitu.

| WS | Scope | Deliverables | Acceptance | Depends |
|---|---|---|---|---|
| WS1.1 Connect deployment | Compose for connect-db + worker + proxy; scheduler (`sync_schedules`); per-provider token buckets; backups + restore test; worker alerts | `deploy/connect/*`, research migration 019 | Restore test passes; synthetic providers run on schedule; egress refusal tests | WS0.2 |
| WS1.2 Provider validation (one agent per provider: Shopify, Razorpay, Shiprocket, Delhivery, Meta, Tally) | Sandbox (G2) validation of datasets, incremental, history, revocation; fix findings; Shopify image `fetchDocument` | adapter versions bumped, trial records (sanitized) | Expected records collected, refusals before egress, revocation verified | WS1.1, provider access |
| WS1.3 Normalizers | `shopify.order`, `shopify.inventory_level`, `razorpay.payment/settlement`, `shiprocket.shipment/return`, `delhivery.tracking`, `meta.insights_daily`, `tally.voucher/item` | `lib/connect/normalizers/*`, `normalized_records` | Golden tests from simulators; idempotent replay | WS0.3 |
| WS1.4 Observed entities + identities + links | Apply WS0.4 DDL to operational migrations; projection worker; deterministic rules with ids/versions; minimal review queue API | operational migrations, `lib/connect/projection/*` | Replay idempotent; probabilistic never verified; tenant isolation suite extended | WS0.4, WS1.3 |
| WS1.5 Pilot intelligence | 4 report kinds ([11 §4](11-intelligence-opportunities.md)) in existing framework with fact/derived/estimate labels and freshness | `lib/intelligence/reports.ts` extensions | Hand-checked against fixture totals; labels present | WS1.4 |
| WS1.6 Merchant connection UI (after design review) | S1–S10 from [08](08-merchant-integration-experience.md) | components under `components/threadflo/` | Approved Figma parity; registry updated | design approval |

Parallel agents: WS1.2 (per provider) and WS1.3 (per normalizer) are independent once WS0.3 is frozen. WS1.4 is a single owner (schema). WS1.6 waits for design.

## Phase 2 — Wider operations (P2)

| WS | Scope | Depends |
|---|---|---|
| WS2.1 Effective-body snapshot of core RPCs | Extract `transition_purchase_invoice`, `sales_visit_command` chain, `apply_stock_delta`, `retail_stock_rows`, `party_account_read` from a fresh install; commit as reference + diff test | — |
| WS2.2 Variants & tracking mode | `product_variants`, `inventory_units.variant_id`, `tracking_mode`; Palki backfill to serialized; quantity paths for receive/sell/return/count/labels | WS2.1, D-14 |
| WS2.3 Capability profile | `business_settings.capability_profile`; hide Production; insight rules respect it | D-13 |
| WS2.4 Authority enforcement + adoption | `authority_for()`; reviewed creation of products from Shopify; recovery-branch PR for opening balances | WS1.4, D-05, D-06 |
| WS2.5 Vision protocol registry + image coverage | replace CHECKs with `vision_protocols`; saree-v1 seeded identically; Shopify image coverage report | WS1.2 (images) |
| WS2.6 Webhooks | ingress + `single` runs | WS1.1 |
| WS2.7 Two-way sync (inventory push to Shopify) | only with authority = Threadflo and approval UI | WS2.2, WS2.4, G5 |

Parallel: WS2.3 and WS2.5 are independent of WS2.2; WS2.2 and WS2.4 touch shared RPCs — **one at a time**.

## Phase 3 — Intelligence depth (P3)
Cap attribute evaluation set and VLM prompts; similarity/assortment; replenishment; forecasting; additional providers (marketplaces); automated recommendations → proposals.

## Merge strategy
- One PR per workstream into a short-lived `integration/post-consolidation-p<N>` branch; contract PRs merge first; each PR runs research acceptance + affected operational suites locally until hosted CI is restored.
- Migrations: operational and research ledgers stay separate; new operational migrations use timestamps after the last V3 file; no string-patching of functions touched by WS2.1 snapshots.
- Never merge to `main` without founder approval; deployment hold stays.

## Release gates
G1–G5 as defined in [07 §4](07-security-and-live-readiness.md). Phase 1 cannot touch Palitu data before G3.

## What can proceed while CI, provider approvals or hardware are blocked
- All of Phase 0, WS1.3 normalizers on simulators, WS0.4 DDL, WS1.5 report logic on fixtures, WS2.1 snapshots, WS2.5 registry refactor, design work for [08].
- Blocked: G2 provider validation (access), G3 (consent/agreement), Bridge on Windows (hardware), hosted CI (billing).
