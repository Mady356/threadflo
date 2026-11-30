# 00 — Executive summary

Audit date 30 Nov 2026. Baseline `b38dd7b2` (head of PR #53, **open, not merged**; application code identical to final tested `98f365fe`). Read-only analysis; nothing merged, deployed, migrated or connected. The Threadflo Brain (Google Drive) was not reachable from this session; repository restatements were used.

## Current state
- **Operations:** a deep, well-tested operational app for a Palki-style fashion retailer: Purchase, Production (job work), Sales (in-store visits, orders, advances, returns, refunds), More/Masters, Bridge (Tally via a desktop agent, printing), Zoho push, Intelligence reports. 207 migrations, strong idempotency/replay/tenant-isolation suites.
- **Connect (research):** a genuinely reusable integration engine — adapter contract with enforced capability declarations, endpoint allowlists, sealed credentials, leased/fenced workers, checkpoints, immutable record versions and observations, documents, broker-verified identity — with adapters for all seven providers. Synthetic plus three owner-approved disposable trials only; live access disabled.
- **Intelligence:** deterministic, versioned reports and insights over operational data only.
- **Vision:** substantial infrastructure (SAM 2.1, DINOv2, Qwen2-VL, pgvector, review, evaluation governance) built for sarees; **real-garment evaluation not run, pilot NO-GO**.

## Major findings
1. **Palitu's first pilot needs almost nothing from Operations.** Its value lies in connecting Shopify, Razorpay, Shiprocket, Delhivery, Meta and Tally data — which the research engine already collects — and in reconciliation/margin/RTO intelligence that no current module computes. (F-012, [11](11-intelligence-opportunities.md))
2. **Online commerce entities do not exist operationally.** No shipment, AWB, courier, sales channel, gateway payment, settlement, fee or ad-spend tables (F-008). They should be added as *observed* entities, not forced into `sales_visits`.
3. **Tracking mode is implicit.** Serialization is decided at purchase receipt by document version and unit (`076`); variants are colour/size in stock metadata (F-002, F-003). A cap business on today's flow gets one barcode per cap.
4. **Saree assumptions are in database constraints** (vision view/region CHECKs `105`, `107`; garment component CHECK `001`), not just labels (F-005, F-006).
5. **Integration credentials have two custody models.** Research is sealed-to-worker and rotatable; operational Zoho/Meta/Bridge use three env keys with passphrase derivation and no key id, decrypted in the web runtime (F-010).
6. **External identity is fragmented** across seven tables; only `bridge_source_records` has a human review workflow (F-011).
7. **Core RPCs evolve by string-patching** installed function bodies (64 migrations) — generalizing Purchase/Sales RPCs requires snapshotting effective bodies first (F-017).
8. **The deferred source-faithful branch is reusable** (enrollment gate, immutable evidence, forward corrections) but conflicts with V3 function bodies, couples triggers into hot payment paths and is Tally/Palki-shaped; not needed for Palitu (F-023).

## Most significant risks
- Real merchant PII/financial data collected before consent, retention, operator-scope and ingress-redaction controls exist (S-06, S-13–S-15).
- Unverified provider behaviour: Shopify live schema, Meta `business` field, Delhivery/Shiprocket without read-only credentials (S-17, S-18).
- No machine-checked guarantee that every API route scopes by tenant (S-11) in a service-role architecture.
- Treating imported records as truth; probabilistic links leaking into money totals.
- Open Zoho test-secret clean-up (no secret found in Git; exposure was terminal + AI session).
- Hosted CI blocked by billing; no hosted environment for the evidence DB.

## Recommended direction
1. **Connect = the research engine, deployed a second time** for merchants (same code, separate DB/keys), plus a scheduler, capability tags, normalizers and a projection worker. No new framework, no new queue service. ([03](03-unified-integration-architecture.md))
2. **Layered data:** originals → normalized → external identities → observed entities → links with verified/candidate/conflict status → authority policies (unknown by default) → adoption only with approval → labelled intelligence. ([04](04-canonical-data-and-source-authority.md))
3. **Palitu pilot = read-only intelligence**: order-to-cash reconciliation, RTO/courier scorecard, SKU health, then estimated contribution margin. ([11](11-intelligence-opportunities.md))
4. **Generalize inventory later (P2)** with first-class variants and a per-variant tracking mode that preserves serialized guarantees; make Production optional through a capability profile. ([05](05-product-inventory-generalization.md))
5. **Vision:** make protocols data, ingest Shopify images with coverage reports, evaluate before any training. ([06](06-vision-generalization.md))
6. Infra: one small worker VM near the existing Singapore stack; vision on demand locally. ([09](09-infrastructure-and-costs.md))

## Priorities
- **P0 (before real data):** Zoho clean-up; consent/retention records; operator scope policy; ingress redaction canary; secret store; dedicated worker host design; route-auth inventory; credential crypto v2; hosted CI restored.
- **P1 (useful pilot):** Connect deployment + scheduler; provider validation (Shopify, Razorpay, Shiprocket first; Delhivery, Meta, Tally next); normalizers; observed entities, identities, links; four pilot reports; minimal connection/consent UI.
- **P2 (wider adoption):** variants/tracking mode; capability profile; authority enforcement and adoption (incl. recovery-branch PR); vision protocol registry and image coverage; webhooks; two-way sync.
- **P3:** cap attribute models after evaluation, similarity/assortment, replenishment, forecasting, more providers, automated recommendations.

## Decisions requiring founder approval (see [13](13-founder-decision-register.md))
D-01 Connect as second instance · D-02 worker VM · D-03 read-only pilot · D-05 authority policy model · D-08 consent/retention/no cross-tenant · D-10 sensitive/export holders · D-11 COGS source (with Palitu) · D-17 PR #53 merge after CI · D-18 provider applications · D-19 Zoho clean-up.

## Answers to the completion criteria
1. Built: see [01](01-existing-system-architecture.md). 2. Reusable: research engine, auth, stock math, review/evaluation patterns ([02](02-reuse-and-development-matrix.md)). 3. To change: variants/tracking mode, capability profile, observed online entities, vision protocols. 4. Safe Palitu onboarding: G1→G3 ([07](07-security-and-live-readiness.md)). 5. Authority: per-business policy, unknown by default ([04 §5]). 6. Vision: [06]. 7. First value: [11 §4]. 8. Open questions: [10](10-palitu-business-requirements.md). 9. Decisions: [13]. 10. Agent organization: [12](12-implementation-roadmap.md).

Machine-readable registry: [registry.json](registry.json).
