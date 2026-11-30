# 01 — Shared architecture

```text
            Connect (Agent 1)                       Normalizer (Agent 5)
  consent · allowlisted egress · original bytes   external identity: product / variant / media
                    │ DocumentResult                          │ identity keys
                    ▼                                          ▼
          ┌──────────────────────── admitProductImage ────────────────────────┐
          │ re-verify consent purpose, host, type, size, checksum             │
          │ sha256 · decode · quality · tenant-scoped dedup · provenance      │
          └──────────────────────────────┬────────────────────────────────────┘
                                         │ ProductImageRecord (view unknown)
                                         ▼
     VisualProtocol (data) ──► view assignment (classifier proposes, person verifies)
       views · regions · tasks           │
       attributes · evidence             ▼
       embedding space          attributeApplicability ──► coverageReport
       verification                      │                   (what photos can / cannot show)
       evaluation                        ▼
                              existing models, unchanged
                    SAM 2.1 · DINOv2 ViT-S/14 · CIELAB colour · VLM
                                         │ ModelAttributeOutput
                                         ▼
                                guardModelOutput ──► proposed | abstained (no value, no confidence)
                                         │
                                         ▼
                      existing human review / promotion  (attributesAccepted: false until a person)
                                         │
             compareProducts ◄───────────┘   evaluateCategory / realWorldReadiness
       category- and space-bounded, never identity
```

## Principles

1. **A category is data.** Code paths do not branch on category. A protocol declares views, regions, tasks, attributes, evidence sources, embedding space, verification and evaluation requirements.
2. **The protocol, not the model, decides what a photograph can show.** `attributeApplicability` is computed from stored, usable views and the protocol. `guardModelOutput` discards any model answer the evidence cannot support and returns no value and no confidence in its place.
3. **Absence is explicit.** Every attribute ends in one of five standings: `image_supported`, `image_supported_unverified_view`, `metadata_provided`, `insufficient_image_evidence`, `requires_metadata`. Nothing is silently omitted and nothing is filled by default.
4. **Visual is not commercial.** Similarity findings carry `commercialIdentity`, `mergesProducts: false` and `proposesLink: false`. Product identity comes only from the canonical link model.
5. **Evaluation before claims.** Every protocol carries an evaluation status. `cap-v0` is `not_evaluated`; `saree-v1` stays `synthetic_only` with its Phase 7 NO-GO.
6. **Nothing auto-accepts.** `attributesAcceptedAutomatically: false` is a validation rule, not a default.

## Where things live

| Concern | Owner | This branch |
|---|---|---|
| Visual protocols, evidence applicability, view interpretation, visual attributes, embeddings, similarity, evaluation | Vision (this agent) | Implemented as pure modules plus a draft SQL |
| Product variants, tracking modes, category attribute schemas (`headwear.cap.v1`) | Agent 3 | Protocols are keyed on Agent 3's `products.attribute_schema_id` (`productAttributeSchemaId`); promotion targets name a field and level in that schema (`productAttribute`) |
| Provider transport, consent enforcement, egress allowlist, original evidence | Agent 1 | Consumed as `DocumentResult`; checks repeated defensively, never re-implemented |
| Provider normalization, canonical product-image relationships | Agent 5 | Consumed as external identity strings passed through unchanged |
