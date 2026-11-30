# 02 — Reuse and development matrix

Complexity: S (days), M (1–3 weeks), L (>3 weeks) for one focused agent with review. Priority per [00](00-executive-summary.md) §P0–P3.

| Capability | Class | Evidence | Depends on | Cx | Risk | Pri |
|---|---|---|---|---|---|---|
| Auth, roles, operational actor | REUSE AS IS | `lib/server/auth.ts`, `operational/authz.ts:52` | — | — | Route gaps undetected | — |
| Route-auth inventory (static check every `app/api/**/route.ts` resolves an actor or a declared alternative) | BUILD NEW | F-026 | — | S | — | **P0** |
| Tenant keys `businesses` / `business_groups` | REUSE (document) | `authz.ts:64-70` | — | — | Confusion in new code | — |
| Business capability profile (`business_settings.capability_profile`) | EXTEND | `004` business_settings; `ModuleNavigation.tsx:6` | D-13 | S | Hiding modules hides data | P2 |
| `feature_flags` table | REMOVE OR SUPERSEDE | unused | — | S | — | P3 |
| Product master (design) | REUSE AS IS | `products`, `056` | — | — | — | — |
| Tenant columns `palki_sku`, `advayam_design_ref` | REMOVE OR SUPERSEDE (move to identities) | `004` | Layer 3 | S | Palki code paths | P2 |
| First-class variants/SKUs | BUILD NEW | F-003, `stock-identity.ts` | D-07 | M | Touches purchase/sales RPCs | P2 |
| Tracking mode on variant | EXTEND | F-002, `076` | Variants | M | Serialized guarantees | P2 |
| Batch tracking | DEFER / REQUIRES BUSINESS DECISION | — | Q-INV-4 | M | — | P3 |
| Stock math & invariants | REUSE AS IS | `lib/inventory/domain.ts` | — | — | — | — |
| Purchase module | REUSE AS IS (Palki) | `purchase_*` | — | — | — | — |
| Purchase orders / procurement | REQUIRES BUSINESS DECISION | none | Q-SRC-3 | M | — | P3 |
| Production module | REUSE AS IS; make optional | `production_*` | capability profile | S | — | P2 |
| Sales visits / orders (in-store) | REUSE AS IS | `027`, Sales V2 | — | — | — | — |
| Observed external orders, payments, settlements, shipments, returns, ad daily, vouchers, expenses | BUILD NEW | [04 §3.2](04-canonical-data-and-source-authority.md) | Connect, normalizers | M–L | Schema sprawl → keep minimal | **P1** |
| Online order adoption into Sales | DEFER | — | D-07, authority | L | Financial integrity | P2 |
| Research adapter contract v1 | REUSE AS IS (+ additive capability tags) | `contract.ts` | — | S | — | P1 |
| Collection engine, leases, checkpoints, versions, observations, documents | REUSE AS IS | `engine.ts`, research migrations | — | — | Scale >50k unmeasured | P1 |
| Broker identity, credential sealing, refresh journal | REUSE AS IS | `23-…`, `15-…` | Hosted identity check | — | — | P0/P1 |
| Connect deployment (second instance) | BUILD NEW (infra only) | [09](09-infrastructure-and-costs.md) | D-01, D-02 | M | Ops burden | **P1** |
| Merchant consent record | EXTEND (trial approvals `015/017`) | S-13 | D-08 | S | — | **P0** |
| Retention defaults & purge | EXTEND | `13-…` | D-08 | S | — | **P0** |
| Scheduler (`sync_schedules`) | BUILD NEW | none | Connect | S | — | P1 |
| Normalizers (Layer 2) | BUILD NEW | none | Contract v1.1 | M | Semantics drift | P1 |
| `external_identities` | BUILD NEW (+ views over 7 legacy tables) | F-011 | — | M | — | P1 |
| `entity_links` + review queue | BUILD NEW (pattern from `bridge_source_records`) | `058` | — | M | Probabilistic leakage | P1 |
| `authority_policies` + `authority_for()` | BUILD NEW | none | D-05 | M | — | P1 (read-only use), P2 (adoption) |
| Webhooks | DEFER | none in research | — | M | — | P2 |
| Shopify adapter | EXTEND (live schema validation, image `fetchDocument`) | `shopify.ts:353` | G2 | S–M | — | P1 |
| Razorpay adapter | REUSE; BLOCKED on partner access | completion README | Provider | S | — | P1 |
| Shiprocket adapter | EXTEND (remittance via file import) | `shiprocket.ts:179` | — | S | readOnly unknown | P1 |
| Delhivery adapter | REUSE; BLOCKED on access | — | Provider | S | readOnly no | P1 |
| Tally research via Bridge | REUSE AS IS | #51 | Bridge on Palitu PC (Q-ACC-3) | — | PC availability | P1 |
| Zoho research adapter | REUSE AS IS | — | Not Palitu | — | — | P3 |
| Meta research adapter | EXTEND (live verification; business-field risk) | first-trial findings | G2 | S | S-18 | P1 |
| Operational Meta store `meta_ads_connections` | REMOVE OR SUPERSEDE by Connect | `20261130020000` | Connect | S | — | P1 |
| Operational Zoho push (`accounting_*`) | REUSE AS IS; harden crypto | `008`, `crypto.ts` | — | S | S-12 | P1 |
| Bridge Tally push, printing, devices | REUSE AS IS | `053` etc. | Windows/printer acceptance | — | Hardware | — |
| Credential crypto (`keyFromEnv`) | REFACTOR (32-byte keys, key id, rotation) | `crypto.ts:7-21` | — | S | Re-encryption migration | **P0** |
| Cloud accounting scheduler | EXTEND (call from worker host) | S-20 | Worker host | S | — | P1 |
| Source-faithful historical adoption | DEFER → REFACTOR | [04 §6](04-canonical-data-and-source-authority.md) | D-05, D-06 | L | Financial | P2 |
| Migration string-patching pattern | REFACTOR (effective-body snapshot first) | F-017 | — | M | Regression | P2 (before RPC changes) |
| Intelligence reports/insights framework | EXTEND | `reports.ts`, `insights.ts` | Observed entities | M | — | **P1** |
| Research comparison/experiments | REUSE (research only) | `compare.ts` | — | — | — | — |
| Living Map | REUSE AS IS | `lib/living-map` | — | — | — | — |
| Vision protocol registry (replace CHECKs) | REFACTOR | `105`, `107` | — | S–M | Saree regression | P2 |
| Cap taxonomy & prompts | BUILD NEW | [06](06-vision-generalization.md) | Palitu photos | M | Unevaluated claims | P3 |
| Shopify image ingestion & coverage | BUILD NEW | `shopify.ts:30` | Connect | S–M | Rights | P2 |
| SAM/DINOv2/pgvector/similarity/review/eval | REUSE AS IS | `016`, `workers/ai` | — | — | Hosted unverified | — |
| Model training/fine-tuning | DEFER | `PHASE7…md` NO-GO | Evaluation | — | — | P3 |
| Vision prototype `3c108b35` | REMOVE OR SUPERSEDE (already superseded) | completion README | — | — | — | — |
| Observability (`ops_*`, PostHog) | REUSE; EXTEND worker alerts | `lib/observability` | — | S | — | P1 |
| Hosted CI | BLOCKED (billing) | completion README | Founder | — | — | **P0** process |
| Production deployment | BLOCKED (hold) | `vercel.json` | Founder | — | — | — |
