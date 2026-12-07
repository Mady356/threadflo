# Product Vision worker and visual evaluation

## Actual worker execution

The standalone Node process claimed the existing queue, used the local source adapter to load one generated garment drawing, ran the current pipeline and published `needs_review`. The same worker executable serves hosted jobs. A Vercel web deploy does not deploy it. The local run did not exercise Supabase Storage or the hosted worker heartbeat publisher.

The read-only probe verified the SAM 2.1 Tiny and DINOv2 ViT-S/14 checkpoints, DINO source digest, and all seven Qwen2-VL manifest files. The installed SAM source checkout was at `2b90b9f5ceec907a1c18123530e92e794ad901a4`. The Qwen revision was `895c3a49bc3fa70a340399125c650a463535e71c`. Python 3.13.0 and the installed version-pinned dependencies matched `workers/ai/requirements.txt`, including Torch 2.14.0, torchvision 0.29.0 and Transformers 4.57.6. The MPS probe took 7.77 seconds. The earlier sandbox probe selected CPU. The measured inference below used explicit **MPS** on arm64 macOS.

| Stage | Initialization | Inference | Process peak RSS |
|---|---:|---:|---:|
| SAM 2.1 | 2.281 s | 1.903 s | 678.4 MiB |
| DINOv2 | 0.642 s | 0.096 s | 678.4 MiB |
| Qwen2-VL | 27.163 s | 10.780 s | 2,381.6 MiB |
| Classical decomposition | Included in stage | 0.630 s wall | Unmeasured |

The first claim followed enqueue by 1.219 seconds. The worker process ran 49.745 seconds, including startup, dispatch and publication. This single unfaulted attempt completed without timeout. The model RSS samples are process high-water marks. They do not establish accelerator memory, total host memory or a throughput/latency percentile. [Raw worker measurements](worker-runtime.log)

The real SQL lease suite verified renewal past the original lease, only one owner under a claim race, expiry, killed-worker recovery, preservation of partial output, cancellation fencing and a bounded hung process. In a second local job the harness deliberately failed the first Qwen subprocess after SAM and DINOv2 completed. An explicit retry on the same queue row reused the exact classical, SAM and DINOv2 checkpoints. The real Qwen subprocess then hit its 180-second timeout and reviewable basic results remained. The retry assertion for semantic completion failed. One of two non-injected Qwen attempts timed out here. The retry ran alongside other local checks, so the cause and pilot timeout rate remain unestablished. Earlier MPS evidence includes a successfully completed partial retry. [Local lease and invoice fault log](leases-invoice.log) · [Partial retry attempts](worker-partial-retry.jsonl) · [Historical worker notes](../../../workers/ai/README.md)

## Hosted readiness gate

Use the existing [worker deployment runbook](../../../workers/ai/README.md) and an explicitly approved isolated staging target. Verify migrations 040 and 041 against that target, keep the existing project binding and offline read-only model mounts, and supervise a single worker with a bounded graceful shutdown. Verify the authenticated owner/admin `/api/internal/product-capture-readiness` response covers private Storage, schema, queue age, recent heartbeat and model checks. Require a live heartbeat from the selected worker, a stale status after stopping it and recovery after restart. A recent heartbeat establishes liveness. Check the model files and terminal job results independently to establish readiness. Docker worker build, Linux/CUDA inference, real hosted heartbeat and load testing were outside the completed run.

Ordinary photographs use the existing independent upload and attachment controls. A worker job should report saved, waiting, partial or needs review as appropriate, retaining the original through failures, retakes and retry. The local Chromium capture workflow passed at four viewports. It verified retake, camera fallback, user-confirmed local attachment on two Purchase lines, independent overview/detail storage and original file hashes after reload while connected attachment was withheld by the fixture. It also verified that invoice intake still accepts PDF. The fixture bootstrap emitted expected 401s and no unexpected browser errors. [Browser capture evidence](browser-photo.log)

Keep ordinary capture available when recognition is held. No suggested attribute, similarity result, inventory identity or product association is accepted automatically.

## Visual accuracy and evidence gaps

| Dimension | Current evidence | Pending independently reviewed data |
|---|---|---|
| Colour | Pipeline produced reviewable output on the synthetic drawing. Real colour correctness unmeasured. | Annotated colour families and colourway changes under fixed and changed lighting. |
| Regions | Pipeline produced 24 regions on one drawing. Count alone is not region correctness. | Reviewed body, border, pallu, neckline and sleeve regions as relevant to approved category protocols. Score overlap and visible-region coverage separately from colour. |
| Motifs | Historical checked-in engineering tests exercised pinned vectors. Real motif identity and placement accuracy unmeasured. | Independently outlined motifs with known placement, scale, novelty and similar-but-distinct pairs. Count unseen and unassessable examples. |
| Visual similarity | Offline JEV fixture tests passed. Two synthetic holdout pairs are engineering evidence. The scripted verifier answered 1/2 overall, explicitly rejected 0/1 different design and abstained 1/2. | Zero eligible real pairs supplied here. Require authorized same-design folds, retakes, changed lighting, colourways, distinct lookalikes, different motifs, partial/blurred views and representative approved garment categories. |

Freeze family-separated development and holdout sets with independent reviewers hidden from predictions. Use the existing blind/adjudication and eligibility controls. Log missing and revoked sources, disagreements, abstentions and exclusions. Report colour, region, motif and retrieval results separately. Similarity is a ranked suggestion that cannot establish supplier article, product, sellable variant or physical inventory identity. Keep JEV offline and maintain separate authorization for training, if separately considered. [Existing real-garment protocol](../../vision/PHASE7_REAL_GARMENT_VALIDATION.md) · [Offline JEV experiment](../../vision/JEV_DESIGN_MATCH_EXPERIMENT.md)

## Reproduce the local worker measurement

Create a new loopback database named `garment_ai_pilot`. Point only `THREADFLO_GARMENT_DATABASE_URL` at it, and leave hosted URLs and provider keys unset. Verify the installed checkpoints first with `scripts/garment-readiness.py`. Use the installed Python and model mounts, set `HF_HUB_OFFLINE=1` and `TRANSFORMERS_OFFLINE=1`, and choose the device explicitly. Initialize the fixture using `scripts/garment-local-db.ts --invoice`, then apply source migration 041 to that same disposable database.

```sh
node --import tsx scripts/ai-pilot-acceptance/worker.ts
node --import tsx scripts/ai-pilot-acceptance/worker.ts --inject-semantic-failure
```

The second command injects a failure in the first semantic subprocess and runs the existing explicit retry. It requires the same saved SAM and DINOv2 results and successful semantic completion. The recorded run failed that completion check.
