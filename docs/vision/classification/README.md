# Product visual enrichment · proposed implementation

This branch extends PR106 (`0741aefc`) on an isolated branch. It does not deploy, migrate a hosted database, modify merchant records or edit the Brain. See [audit](AUDIT.md), [frozen taxonomy](TAXONOMY.md), [machine-readable taxonomy](../../../lib/vision/category/taxonomies/cap.v1.json), and the [corrected 1.1 proposal](TAXONOMY-1.1-PROPOSAL.md), which separates bill length from curvature without changing the evaluated version.

Photos enrich an explicitly bound existing profile. Supplier-scoped article identity, verified integration mappings, product/variant binding, stock and transaction writers remain unchanged. There is no classification create/merge/match action. Existing saree vocabulary and `cap-v0` history remain valid.

## Shared pipeline and authority

The existing worker still performs SAM/DINO/photographic colour analysis. An optional Jev stage uses the same job lease, source snapshot, permission recheck, checkpoint publisher and profile compare-and-swap. Jev proposes structured visual attributes; SAM supplies candidate geometry; colour supplies photographic measurements; DINO supplies representations, similarity and discovery. None establishes exact fibre composition, brand authenticity, fit or operational identity.

The 58-field cap taxonomy extends the existing category protocol. Only 13 attribute groups are asked of Jev in this experiment; other fields explicitly report unsupported or authoritative-record-required. Independent style, closure, panel and decoration questions preserve compatible characteristics. Multiple decoration instances use existing logical regions; this initial automated classifier does **not** localize or separately classify each decoration instance. Arbitrary visible text requires OCR/human entry, not Choice questions. There is no new OCR claim.

Observations append to the existing `clothing_profiles.document`: source assets/evidence, model and question version, taxonomy version, photographic hashes, processing time, uncalibrated confidence and supersession remain attached. Existing review events select or correct values. New model output never auto-selects a field or replaces a reviewed value. Variant-owned commercial fields require an exact variant. The shared `productEvidence.visualIntelligence` projection exposes suggested/confirmed/rejected/conflicting evidence to all authorized agent consumers. Complete stored histories support timestamp cutoffs; current photo-selection history cannot be reconstructed from a compact UI copy.

An identical merchant/entity/profile, ordered original and prepared bytes, questions/options, preprocessing, model and taxonomy fingerprint reuses its durable receipt. Dispatch intent is reserved before transmission. HTTP errors and unknown dispatches stay distinct from visual abstentions; there is no automatic paid retry. Resolve ambiguous outcomes with the provider before retrying. A crash after receipt persistence but before profile import reuses receipts and imports idempotently.

## Configuration and deployment boundary

Both new classification and historical cap comparison are off by default. Routine comparison now additionally requires `THREADFLO_CAP_COMPARISON_EXPERIMENT=1`; previous comparison flags alone do not enable the staff prompt. Historical model evidence remains stored.

For a future separately approved staging activation:

1. Review and integrate [execution-cache SQL](sql/001_execution_cache.draft.sql) into the coordinated migration chain. It has **not** been applied remotely. This is an execution/receipt cache, not a second accepted-attribute table. RLS denies browser roles; immutable terminal receipts and scope checks are tested on disposable PostgreSQL.
2. Configure `THREADFLO_PRODUCT_CLASSIFICATION=1`, exact `THREADFLO_CLASSIFICATION_BUSINESS_ID` and `THREADFLO_CLASSIFICATION_ENTITY_ID`, and a comma-separated `THREADFLO_CLASSIFICATION_PUBLIC_SHA256S` allowlist. The initial implementation permits only explicitly allowlisted public bytes. Merchant consent/data-authorization UX is not implemented.
3. Supply `TYPESAFE_API_KEY` server-side and `THREADFLO_CLASSIFICATION_JOB_BUDGET_USD` (default $0.05, maximum $5). Do not put credentials in browser variables, profile documents or Git.
4. Add a shared account/experiment spend reservation before enabling multiple hosted jobs. The hosted adapter currently enforces a per-job ceiling; the offline replay used here enforces the **whole $5 experiment ceiling** with an exclusive lock, durable usage and worst-context reservations. A per-job ceiling is insufficient for broad service activation.

The original photo/review workflow remains usable during analysis. The existing optional Passport detail editor now lists cap attributes and preserves source evidence during a correction. Compatible cap multi-values can be selected together. No new wizard was introduced. [Figma proposals](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7?node-id=3045-63) show wording, placement, optional view and conflict cues that still need approval. Approved pages were not edited.

## Public-photo experiment

The frozen benchmark contains 60 products / 74 distinct photos: three calibration products and 57 evaluation products; six evaluation museum objects have three views. Public CC0 Smithsonian photographs and explicitly licensed Commons photographs are attributed in the manifest. Retailer research informed vocabulary, but retailer images were not submitted. There are no authorized Palitu photos in this set.

All 243 real TypeSafe calls completed on `jev-1.14.0`: 1,058,084 input tokens and 125,056 output tokens. Published input pricing gives **$0.044439528 estimated spend**, output free, RunPod $0. No infrastructure was rented. Prepaid access was verified privately; the dashboard says statistics may be delayed, so this is not settled per-run billing. Nothing was purchased or recharged.

| Check | Result | What it measures |
|---|---:|---|
| Headwear type, first photo, museum specifications | 4/5 answered concordant | Five independently documented catalogue labels, not merchant accuracy |
| Headwear type, first photo, Commons categories | 45/46 answered concordant; 3 abstentions /49 labels | Noisy source-category concordance |
| Primary photo colour, Jev | 43/53 answered agreement; 3 abstentions /56 labels | Non-blind AI development-label agreement |
| Primary photo colour, unchanged CPU surface baseline | 16/56 agreement | Same AI labels; largest unverified surface can include background |
| Additional views, six paired objects | 33 → 48 proposed values | Coverage gain, **not** measured accuracy gain |
| Confident catalogue mismatch | P005: `flat_cap` vs documented baseball cap; 0.91 single /0.94 multi | Uncalibrated confidence is not acceptance evidence |

Per-attribute CSVs include all 58 fields and unsupported/not-evaluated rows. Generic embroidery metadata is not a flat/raised technique label. Precision/recall is not identifiable for positive-only, incomplete multi-label references. No human attribute labels were supplied. Six museum objects cannot establish modern catalogue multiview performance. Prior development objects are flagged, not called held-out examples.

The view guard withheld 226 raw claims over all 81 groups; this is a policy diagnostic. Jev supplied the view labels itself, so guard survival is not independent visibility verification. First-photo evaluation proposes 314/741 attribute-group values (42.4%); 427 abstain. Review effort at 5–15 seconds/value is a **26–79 minute scenario**, not observed staff time.

Two methodological defects are retained rather than concealed: `short_bill` in the frozen brim-shape vocabulary mixes length with curvature, and generic embroidery subtypes cannot be verified from listing photos. The next taxonomy version must separate bill curvature from length and gate technique on adequate detail evidence. Do not interpret the two brim-label mismatches as proof of incompatible construction. Do not rewrite this frozen version or tune its scoring to erase them.

The combined mode copies mappable catalogue input facts with provenance and preserves visual conflicts. Generic “embroidery” remains an unmapped source fact when the taxonomy only offers specific techniques; it cannot establish flat or raised embroidery or count as canonical technique coverage. Copied facts contribute coverage, not predictive accuracy. Synthetic commercial examples demonstrate joins and denominators; they are not the pictured products' actual sales, costs or performance.

## Reproduce

From the repository root, after `npm ci --ignore-scripts`:

```sh
node --import tsx scripts/vision-classification/tests.ts
node --import tsx scripts/vision-classification/score.ts docs/vision/classification/benchmark
node --import tsx scripts/vision-classification/report.ts docs/vision/classification/benchmark
```

These commands score saved receipts and do not call a provider. `replay.ts EVIDENCE_DIRECTORY --complete` verifies frozen manifest/questions/images and reuses all completed receipts; it dispatches **only missing** requests. Set the private server-side `TYPESAFE_API_KEY` or use the documented mode-600 private key file. Never remove receipts to force a retry. Collection/freezing scripts refuse to overwrite a frozen manifest; re-collection is a new experiment, not a reproduction of identical image bytes.

The visual report, per-product and per-attribute CSVs, raw receipts, enriched profile examples and seeded business-query outputs are in `benchmark/`. A complete local bundle also retains account screenshots and local UI evidence; those account details are not committed.

## Decision

Continue as supervised visual enrichment with explicit review, not automatic promotion. Headwear and coarse photographic colour merit a human-labelled Palitu validation. Panel count, closure, finish, technique and aesthetic labels remain experimental or unknown until suitable views and labels exist. Exact commercial fields continue to come from verified records. Next milestone: agree the proposed review states, repair the brim axes in a new version, human-label representative authorized Palitu products by view and decoration instance, then activate a tightly scoped staging worker with centralized budget reservations. Matching accuracy is a separate experiment.
