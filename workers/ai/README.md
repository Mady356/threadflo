# Standalone product-photo worker

The existing Node database queue consumer invokes the classical, SAM 2.1 Tiny, DINOv2 ViT-S/14 and Qwen2-VL-2B processes. This is not another queue. A Vercel web deployment does not deploy this worker.

## Verification status — 2026-10-03

- Independent local Node worker and PostgreSQL leases tested.
- Real kurta: SAM/DINO ran on MPS. The first semantic attempt timed out after 180 seconds; an explicit partial retry completed semantic inference and reused the persisted SAM/DINO outputs unchanged. Suggestions remained unreviewed.
- Read-only probes verified SAM, DINO weights/source and the pinned semantic manifest. Sandboxed probes report CPU; actual out-of-sandbox inference reported MPS.
- **Container build and hosted execution remain unverified:** Docker CLI exists but the engine is unavailable. No infrastructure was provisioned or remote migration applied.
- Dependencies are version-pinned. Build on the target Linux architecture, audit dependencies and pin the resulting image digest before release. This package is not a certification of GPU compatibility or reproducibility.

## Infrastructure and models

Use one supervised long-running worker, private egress to the approved Supabase project, writable temporary space and read-only model mounts. Concurrency is one model job per process. Measure peak memory before scaling. CUDA requires a compatible, explicitly approved NVIDIA host/runtime.

Mount the existing approved files, not private customer photographs:

- /opt/threadflo/models/sam2/sam2.1_hiera_tiny.pt
- /opt/threadflo/models/semantic/qwen2-vl-2b/
- An approved DINO Python source tree and checkpoint at the configured paths.

SAM commit: 2b90b9f5ceec907a1c18123530e92e794ad901a4.
Qwen revision: 895c3a49bc3fa70a340399125c650a463535e71c.
Checksums are in scripts/model_manifest.py and scripts/vision_pretrained.py. Model downloading is an explicit provisioning step, never a page request. DINO uses an offline source tree with pretrained=False and a verified local checkpoint.

## Explicit secret file

Mount /run/secrets/threadflo-worker.env; never bake it into an image or commit it.

```dotenv
SATVASEEKR_APP_ENV=staging
NEXT_PUBLIC_SATVASEEKR_APP_ENV=staging
THREADFLO_EXPECTED_SUPABASE_REF=zfxfdnwidxkwbznmnwoy
NEXT_PUBLIC_SUPABASE_URL=https://zfxfdnwidxkwbznmnwoy.supabase.co
SUPABASE_SERVICE_ROLE_KEY=<approved staging server credential>
THREADFLO_WORKER_KIND=garment
THREADFLO_VISION_DEVICE=cuda
THREADFLO_VISION_PYTHON=/opt/vision/bin/python
THREADFLO_DINO_SOURCE=/models/dinov2-source
THREADFLO_DINO_CHECKPOINT=/models/dinov2_vits14_pretrain.pth
THREADFLO_GARMENT_LEASE_SECONDS=60
THREADFLO_GARMENT_HEARTBEAT_MS=10000
HF_HUB_OFFLINE=1
TRANSFORMERS_OFFLINE=1
```

Use mps on a compatible Mac, cpu on a CPU host, or auto (CUDA → MPS → CPU). An explicit unavailable device fails. Report actual device/fallback, not only requested device. Keep THREADFLO_GARMENT_DATABASE_URL and local test-auth variables unset on hosted workers. Existing environment/key guards remain active. An optional OpenAI key enables the existing quick-detail provider; open-weight local tests do not require it.

## Build and run after approval

```sh
docker build -f workers/ai/Dockerfile -t threadflo-product-worker:test .
node --env-file=/absolute/path/to/approved-worker.env --import tsx scripts/garment-worker.ts
```

For containers, mount models and the secret file, configure restart supervision and a shutdown grace period longer than a bounded stage. SIGTERM stops new claims; the active job continues heartbeating until completion or timeout. Forced termination relies on lease expiry and fenced replacement publication.

## Readiness, recovery and timing

Migrations 040 and 041 require target approval and predecessor-schema verification. Owner/admin GET /api/internal/product-capture-readiness reads database/schema, private storage, worker last-seen/capabilities and tenant backlog without inference.

Worker heartbeat: 30 seconds. Capability check: startup only. Missing files never count as model-ready. Polling never claims jobs or consumes attempts. Migration 041 permits explicit retries of failed partial stages, retaining successful outputs, with at most three attempts.

Local kurta: first attempt total 205.7 s; SAM initialization 5.81 s / inference 4.60 s; DINO initialization 4.68 s / inference 1.03 s; semantic timeout 180 s. Successful partial retry: semantic initialization 13.05 s / inference 6.34 s, with unchanged SAM/DINO outputs. One intervening test-harness attempt omitted the original-source directory and failed safely; the fixture and persisted results were retained. This is one local fixture, not an accuracy or latency SLA. Models remain isolated per subprocess; warm reuse is not implemented. Do not promise lower inference latency.

Rollback: stop new claims via the supervisor, retain jobs/assets/profiles and audit history, restore a compatible web/worker build, and review in-flight leases before resuming. Do not blindly reverse migrations or disable ownership fencing.
