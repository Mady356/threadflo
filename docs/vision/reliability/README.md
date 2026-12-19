# Cap visual reliability

Benchmarked from 6713a3e1 against the consolidated staging candidate dab365e5. Both prior experiments remain frozen. This iteration keeps the 58-field taxonomy and the existing merchant screens. The [prior Figma proposal](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7?node-id=3047-66) limits optional suggestions to colour appearance and brim shape.

## Artwork diagnosis

The original held-out artwork result reproduces as 61 correct labels, 154 extras, zero misses and 0/31 exact sets among scored proposals. The raw-to-extracted audit reconstructs each set using explicit provider yes answers after the visibility gate. No false positive was added by parsing or scoring. The most frequent extras were other (31), character (30), badge (21) and letter (20). The broad independent questions can affirm overlapping semantics for the same pixels, and the original prompts supply little contrast between adjacent options. AI references can also disagree on borderline forms. The evidence pinpoints excess positives in model responses, while the design experiment changes several prompt features together and cannot isolate all causes. Missing visibility questions now produce a contract error instead of a crash. Regression coverage includes negative, uncertain, hidden and malformed answers.

Development uses 30 prior photos chosen by image-hash order, with three excluded as calibration. All methods below use the same 14 scorable AI-consensus photos from the remaining 27. Empty proposals count as misses wherever the reference includes labels. B tests the single predominant form, so its full-set recall penalizes legitimate secondary forms. F verifies only the first-stage positives and matched E on this sample.

| Method | Correct | Extra | Missed | Exact sets |
|---|---:|---:|---:|---:|
| A Frozen binary | 29 | 74 | 0 | 0 |
| B Predominant form | 11 | 3 | 18 | 4 |
| C Constrained independent questions | 27 | 42 | 2 | 0 |
| D Conditional routing | 26 | 32 | 3 | 4 |
| E Explicit evidence | 27 | 42 | 2 | 0 |
| F Second-pass verification | 27 | 42 | 2 | 0 |
| Reversed choice order | 29 | 76 | 0 | 0 |
| CLIP descriptive prompts | 10 | 44 | 19 | 0 |
| DINO nearest labelled neighbour | 7 | 4 | 22 | 0 |

D was frozen for the fresh comparison. It reached 44.8% precision, 89.7% recall and 59.8% F1. It checks artwork presence, then routes text, graphic or mixed evidence. Compatible values may coexist. Median/p95 provider round trip per photo was 263/451 ms, excluding hosted queue and application latency. This supports research and manual review only. The fresh set contains three eligible brimmed caps and one off-domain control. A/D predictions are saved and awaiting independent founder labels. The exercise includes those photos plus six development disagreements, five fields per photo and a JSON export. Fresh images lack the requested range of independently documented multi-view products.

## Model routing

- Keep Jev as an optional colour and brim proposal and investigate cap boxes as a localization seed. Use the D prompt for artwork research. Technique, typography and fine construction still require close views and human review. Manufacturer, material composition and other supplied facts belong in merchant or supplier records.
- Use DINOv2 for visual neighbours and clustering. Its 0.12 ms CPU median here measures cached-vector search only. Reference labels were separately drawn from the rest of the development gallery. The experiment does not establish SKU identity.
- CLIP ViT-B/32 produced zero-shot propositions using paired descriptive positive and negative prompts. Median CPU image encoding plus scoring was 42 ms after startup. Its artwork result was weaker than Jev D. The runtime reused cached weights. [CLIP checkpoint](https://huggingface.co/timm/vit_base_patch32_clip_224.openai) · [DINOv2](https://github.com/facebookresearch/dinov2)
- Qwen2-VL-2B loaded its existing Apache-2.0 weights and stalled before the first CPU judgment. No accuracy or GPU latency is available. Florence-2-base (MIT) is a candidate for grounding and OCR. SigLIP2 base (Apache-2.0) is a candidate for descriptive classification. InternVL3-2B supports image-to-text and publishes MIT terms with an Apache-2.0 Qwen component. Two-billion-parameter checkpoints alone need roughly 4 GB at BF16 before vision activations, cache and runtime overhead. Exact peak GPU allocations need a measurement. [Qwen](https://huggingface.co/Qwen/Qwen2-VL-2B-Instruct) · [Florence](https://huggingface.co/microsoft/Florence-2-base) · [SigLIP2](https://huggingface.co/google/siglip2-base-patch16-224) · [InternVL](https://huggingface.co/OpenGVLab/InternVL3-2B)
- Paired whole-cap box IoU was 0.958 Jev vs 0.679 saved SAM on 29 photos against one approximate AI box reviewer. Boxes are not masks. Decoration-crop OCR did not improve strict transcription. All three Tesseract inputs scored 0/21 exact against AI text references. Geometry overlays and input transcripts are in the local evidence. Pixel masks, crown/brim separation, technique and artwork colour need human region references before further claims.

## Business evaluation

The read-only harness uses saved DINO vectors and a hypothetical attribute fixture with synthetic transaction outcomes. Known related source families stay together, with 85 earlier training groups and 23 later test groups. The feature set includes price, discount, stock limit, selling days, advertising, returns and month. Ridge uses training-only scaling. Unit MAE for A/B/C/D was 5.50/4.29/4.84/4.28 when a visual effect was planted and 2.37/2.77/2.97/3.04 in the negative control. Receipts carry product, as-of and outcome authority. They are offline research results, not live prediction logs. Similarity, cluster and replenishment candidates are inspectable. Real demand value requires dated authorised outcomes, stockout windows, exposure history and a more complete design-family key.

## Hosted rehearsal and cost

The previous queue delay was 194–196 seconds before supervised claims. The worker currently sleeps one second when idle, uses a 60-second lease and renews every 10 seconds by default. This timing points to availability and manual scheduling as the first variables to test. A warm service can reuse models and caches. Scale-to-zero saves idle cost but adds startup and cache misses. CPU ran CLIP and cached search locally, while Qwen CPU did not meet an interactive latency target. GPU throughput and hosted stage p95 remain unmeasured.

The disposable PostgreSQL rehearsal passed 16 concurrent attempts, duplicate fencing, tenant checks, reconciliation and direct mutation denial. When this study was written, the staging connector denied read-only project SQL, so recovery readiness, migration state and worker heartbeat were unverified. Later on December 12 (commit `653f76d3`), [HOSTED_PILOT.md](../classification/HOSTED_PILOT.md) recorded a fresh checkpoint and scoped restore rehearsal on staging project `sfspqwxkkurnajxywekc`, followed by both classification migrations (`20261212083404_visual_classification_readiness.sql` and `20261212130000_cap_classification_worker_lane.sql`) applied and read back there. No worker or budget epoch was activated, no fresh classification heartbeat exists, and production is unchanged. Before activating, confirm app and worker SHA and compare pending jobs and receipt counts. Then enable one funded epoch and an exact public image allowlist on a supervised worker. Test two staff uploads concurrently plus a replay and interrupted job. Inspect exact product, variant, original photo and correction after reload. Capture upload, preprocessing, queue, inference, persistence and display timings separately. Rollback starts by disabling dispatch and draining the new worker. Preserve the ledger and reconcile outstanding paid intents before reverting application configuration. Restore the verified snapshot only if the migration itself damaged staging state. Local cap SQL and Smart Capture tests cover publication, corrections, retry and attachment isolation. New hosted proof is pending.

Illustrative monthly estimate with three 0.5 MB images per product, 1,200 Jev input tokens per photo, 5% extra compute/inference allowance, $0.025/GB-month assumed storage, and 4 active GPU seconds per photo at $0.89/hr. Burst GPU time is a planning assumption, not a measured service. Compare against a continuously running GPU at 730 hours/month. Excludes egress, taxes, database and app hosting.

| New products/month | Jev | New storage/month | Burst GPU | Total burst | Total always-on GPU |
|---|---:|---:|---:|---:|---:|
| 100 | $0.02 | <$0.01 | $0.31 | $0.33 | $649.72 |
| 1,000 | $0.16 | $0.04 | $3.12 | $3.31 | $649.90 |
| 10,000 | $1.59 | $0.38 | $31.15 | $33.11 | $651.66 |
| 100,000 | $15.88 | $3.75 | $311.50 | $331.13 | $669.33 |

Storage accumulates with retention and replicas. [TypeSafe pricing](https://typesafe.ai/pricing) · [RunPod pricing](https://www.runpod.io/pricing)

The study used 213 paid Jev calls for an estimated $0.038025, including calibration and fresh predictions. Ledger holds are zero. RunPod spend was zero.

## Palitu decision

Proceed with founder labelling and a supervised public staging rehearsal. Merchant rollout requires scoped image consent, human evaluation on real Palitu images, an independently verified hosted worker and recovery path. Keep DINO for internal appearance discovery. Keep optional colour and brim proposals. Route artwork to research, require human confirmation for fine traits, and remove catalogue identity, composition and other factual specifications from image inference.

The new local evidence is in `benchmarks/results/threadflo-cap-reliability-20261212`. Open `founder-review.html` directly for the blinded session and `report.html` for model results. The new evidence occupies about 12.6 MiB, with about 0.1 MiB of source growth before commit. Existing weights, environments and benchmark images were reused. The temporary CLIP dependency directory was removed.
