# Product visual enrichment audit

Base: PR [106](https://github.com/Mady356/threadflo/pull/106), `0741aefc4af1a363da64d8674bb5c84a74519832`. PRs [57](https://github.com/Mady356/threadflo/pull/57) and [104](https://github.com/Mady356/threadflo/pull/104) are already in this candidate. This isolated branch does not migrate or modify hosted merchant records.

## Authority read before implementation

Read Brain [00](https://docs.google.com/document/d/1YJcXg9jdMko023ch7i19knzE3bJD23Fq41-rgWt_Q7c/edit), [02](https://docs.google.com/document/d/19FIUkMFuN2y0FOR-TzpngBT32x4XIzwqEfjL9VaPNKM/edit), [03](https://docs.google.com/document/d/145bD1z9FSV3mdhgboGhzsn4ysQJgRfj4RMfy7rzSYEk/edit), [06](https://docs.google.com/document/d/1Ac4df_gKVuB_nLcQtbIlLv1iwHM8i5XcG5MEvbXoGRI/edit), [07](https://docs.google.com/document/d/1dm-RtG1fbWCkZ7dQJPoo7nLAmVvIU5QlOaoNTSGAFwA/edit), and [08](https://docs.google.com/document/d/1BdZkSM-xQZrUFpFvNwiVzhQPin08TTl4g0dyTlxqffo/edit) through Drive. INT-CORE-002 preserves supplier-scoped designs and verified variant links. INT-VIS-03 separates analytical motif identity, appearance and operational product identity. INT-AGT-002/007 reuse shared product evidence. The owner's classification brief supersedes the older research-only Jev-verifier direction; it does not authorize live catalogue changes. Brain is read, not edited.

Reviewed original Figma file `ecM1Kq4dgHe4s4uuesqtK7`, starting at the approved workflow index `454:30`. Proposed states remain separate from approved flows. The merchant experience continues to use existing photo upload, background status, Product Passport suggestions and correction controls.

## Reuse and gaps

| Existing capability | Source | Decision |
|---|---|---|
| Supplier-scoped article identity, business codes, product/variant attributes and verified provider mappings | `lib/products/attribute-schemas.ts`, canonical and retail transaction modules | Preserve. Classification has no create, merge, mapping, stock or variant-assignment tool. Photos enrich a pre-existing profile. |
| Category-independent visual protocols; exact saree vocabulary compatibility | `lib/vision/category/{protocol,saree,cap,index}.ts`; PR57 | Extend the registry with a versioned cap taxonomy. Preserve `cap-v0` and `saree-v1`. Separate silhouette, panel count, mesh and closure; they are compatible axes. |
| SAM2.1, pinned DINOv2, photographic CIELAB colour, Qwen and source-bound feature cache | `lib/visual-decomposition/`, `workers/ai/`, `lib/server/garment-worker.ts` | Reuse. SAM and DINO remain geometry/representation tools, not sources of brand, fibre composition or fitted size. CPU colour remains photographic measurement. No retraining or duplicate encoder service. |
| Photo ownership and multiple views | `capture_assets`, `clothing_profiles`, `product_profile_bindings`, `currentViews` | Reuse original bytes/hashes and immutable draft origins. Explicit profile/product/variant binding remains authoritative. Do not infer view completeness from a single front photo. |
| Observations, evidence, model runs and append-only reviews | Canonical Smart Capture JSON schemas, `profile.ts`, `passport-review.ts` | Extend the existing vocabulary and optional observation provenance. Reuse profile CAS and existing accept/reject/manual-correction route. No parallel accepted-attribute table. |
| Product Passport and intelligence | `resolveProductKnowledge`, `productEvidence`, Product/Stock reviewed inputs | Reuse for all agent consumers. Pending suggestions and source conflicts remain visible; commercial declarations and human selections are not overwritten. Historical queries must use complete stored history, not compact presentation copies. |
| Hosted queue, leases, heartbeat, resumable checkpoint publication | Existing garment queue/worker and capture jobs | Add an opt-in classifier stage to the existing job; publish request intent before dispatch and receipts before profile import. Ambiguous dispatch is not automatically billed again. |
| Jev image preparation and live path | `lib/vision/caps/jev.ts`, museum and hosted staging evidence | Reuse `providerImage`, fixed `jev-1.14.0`, anonymous assets and typed Choice answers. Preserve raw answers, request IDs, model and usage. Classification is a separate experiment from design verification. |
| Human promotion of analytical motif facts | `vision_attribute_promotions`, migration113 | Keep the narrow reviewed motif promotion intact. Classification adds suggestions; accepting a visual field does not change supplier mappings or operational records. |

## Consequential constraints

The canonical clothing vocabulary did not include caps, although PR57's provisional protocol did. Cap attributes cannot simply be appended to a saree-only schema. The extension must update the shared vocabulary, schemas, generated types and review validation together. It must not reinterpret historical saree rows.

The existing profile resolver can support complementary photos, but it groups by component/region/attribute. Independent decorations therefore require distinct existing logical regions; a single global technique field cannot identify separate front and rear decorations. Hidden views stay insufficient evidence, including negative claims that an unphotographed surface is plain.

Jev Choice cannot transcribe arbitrary visible text. Verbatim text remains an OCR/human task, explicitly unsupported by this classifier. Exact composition, dimensions, fit, official colourway, origin and authenticity are not visual facts. Aesthetic labels are inferred, subjective suggestions.

The hosted rehearsal proved integration on three museum examples. It did not measure merchant accuracy. PR106 separately records a supplier-import staging ACL blocker; this experiment does not fix or widen that permission.

## Public taxonomy research

Public retailer text informs vocabulary; its photos are not assumed licensed for inference. No Palitu catalogue or processing permission was supplied for this experiment.

* [Urban Monkey catalogue](https://www.urbanmonkey.com/en-us/collections/collab-caps): separate style, fabric, colour, use and structured/unstructured crown filters. Its [Metal Head Trucker](https://www.urbanmonkey.com/collections/snapback-caps/products/metal-head-trucker) illustrates why marketing style and actual closure must be separate: the product describes a mesh build, metal badge and hook-and-loop strap.
* [New Era silhouette guide](https://www.neweracap.com.sg/pages/silhouette-guide-find-your-fit) and [59FIFTY guide](https://www.neweracap.co.uk/blogs/style-guide/59fifty-style-guide): licensed silhouette/collection names are commercial metadata, distinct from visible crown, brim and closure measurements.
* [The Souled Store cap range](https://shop.thesouledstore.com/en-us/collections/caps): colour blocking, texture, themes and frayed finishes; [Baseball Cap: Thirteen](https://shop.thesouledstore.com/products/baseball-cap-thirteen) also separates supplied commercial information from appearance. One locale's page contained unrelated T-shirt description text: catalogue information is not automatically ground truth for every field.
* [Bonkers Corner caps](https://www.bonkerscorner.com/collections/caps) and [accessories](https://www.bonkerscorner.com/collections/accessories): text-led designs, styling language and snapback terminology. Product names are neither visual labels nor evidence of material or authenticity.

Provider contract checked 11 December 2026: [models](https://docs.typesafe.ai/models), [images](https://docs.typesafe.ai/images), [Choice](https://docs.typesafe.ai/primitives/choice), [errors](https://docs.typesafe.ai/api/errors), [pricing](https://typesafe.ai/pricing). Current TypeSafe permits questions up to context limits, unlike the earlier JevModel reseller's eight-question limit. Conservative eight-question batches remain explicit application policy. Image edges must be 280–1568px. Pin the model and preprocessing, do not use `jev-latest`.
