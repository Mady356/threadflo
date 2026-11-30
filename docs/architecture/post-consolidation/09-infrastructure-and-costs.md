# 09 — Infrastructure, synchronization runtime and operating costs

## 1. Is the existing runtime suitable for long-running collection?

| Runtime | Suitable for | Not suitable for | Evidence |
|---|---|---|---|
| Vercel functions (Next, `sin1`) | UI, short API calls, OAuth start/callback (with redaction), short drains (≤300 s) | Multi-hour backfills, holding provider credentials, persistent leases, egress allowlisting | `app/api/bridge/cloud/worker/route.ts` `maxDuration=300`; research doc 15 (web must not decrypt credentials) |
| Operational Supabase | Canonical/observed entities, identities, authority, intelligence | Raw provider payload archive (PII-heavy, large), researcher access | design principle; `13-…` |
| Research collector (Docker, internal networks, egress proxy) | Leased, checkpointed, rate-limited collection with sealed credentials | — (only local today) | `deploy/research-local/*`, `engine.ts` |
| Bridge agent on merchant PC | Tally reads/writes, printing | Anything when the PC is off | `sync_jobs` leases |
| Garment/vision worker | Batch image jobs on CPU/MPS | Interactive latency; hosted GPU unverified | `workers/ai/README.md`, `PHASE7…md` |

Conclusion: **one small always-on worker host is required**; everything else already exists. No queue service (SQS/Kafka), no Kubernetes, no new database product.

## 2. Recommended pilot deployment (2–3 merchants)

```
Vercel (existing)            Operational Supabase (existing, Singapore)         Worker host (NEW, 1 small Linux VM in Singapore or Mumbai)
 Next app, Connections UI ──► observed_* · external_identities · authority     ┌─ docker compose ──────────────────────────────────────┐
 OAuth start/callback  ───────────────────────────────────────────────────────►│ connect-db  (Postgres, research schema, private net)   │
   (callback forwards code+state to broker; no token in web)                    │ connect-worker (engine + scheduler + normalizers +     │
                                                                                │                 projection to Supabase via narrow RPCs)│
                                                                                │ egress-proxy  (per-tenant provider allowlist)          │
                                                                                │ backups: nightly encrypted pg_dump → object storage    │
                                                                                └────────────────────────────────────────────────────────┘
Research DB: same image, **separate** compose project/database/keys; started only when a research task is authorized.
Vision: run on the owner's Mac on demand for pilot batches; no hosted GPU.
Bridge cloud accounting drain: triggered by the worker host's scheduler calling the existing bearer-protected route (fixes S-20) — no new service.
```

Secret management: provider client secrets and worker private key in the host's secret store (e.g. systemd credentials or a managed secret manager); never in the web environment. Keychain remains for local development only.

Monitoring: existing `ops_*` + PostHog for the app; for the worker, a heartbeat row per worker (`research.collector_heartbeats` exists) plus an alert on: stale heartbeat, run failures > N, connection `authorization_required`, dataset not refreshed within its SLA. A daily summary to the operator is enough for pilots.

Backups & recovery: evidence DB nightly dump + weekly restore test into a throwaway container (the restore rehearsal is already a release gate in the completion README). Operational Supabase backups per existing plan.

## 3. Synchronization concerns

| Concern | Handling (existing → added) |
|---|---|
| Multiple tenants / connections | Runs keyed by connection; one active run per (connection, dataset) — add unique partial index |
| Provider quotas | `manifest.rateLimit` per adapter → add per-(provider, account) token bucket shared across worker processes (table row lock), since Shopify/Razorpay quotas are per shop/account |
| Concurrent workers | `claim_run` leases with fencing (existing) |
| Backpressure | Scheduler enqueues only when the previous run for that dataset finished; backfill runs at lower priority than incremental |
| Duplicate / out-of-order events | Version dedup + `sourceUpdatedAt` ordering (existing); projections idempotent on version id |
| Provider outages | `TransientProviderError`/`RateLimited` with deferred backoff up to 24 h (`engine.ts:136-137`) |
| Cost controls | Per-tenant caps on history window, document bytes and run frequency in `sync_schedules`; refuse >250k compare (existing) |
| Worker crashes | Lease expiry → another worker resumes from checkpoint (existing, tested) |
| Stale data | `last_complete_run_id` per dataset (existing) → freshness shown in UI and on every report |
| Large historical imports | Monthly `range` windows; Shopify bulk operations later if needed (P2); 50k+ per dataset not yet benchmarked (`13-…`) — benchmark before onboarding a large merchant |

## 4. Cost assumptions (order of magnitude — verify current vendor pricing before committing)

| Item | Pilot assumption | Notes |
|---|---|---|
| Vercel, Supabase | Existing plans; marginal | Observed entities for 2–3 small merchants are small (tens of thousands of rows/year each — **assumption**, confirm Palitu order volume Q-SHOP-1) |
| Worker VM | 2 vCPU / 4 GB, ~USD 10–40/month class | Postgres + worker + proxy fit; raise memory if comparisons/benchmarks run there |
| Object storage for backups/images | a few USD/month at pilot scale | Product images: count × average size from Palitu's Shopify catalogue |
| AI APIs | Only if D-09 approves an API VLM for cap attributes; batch, capped per tenant | Local Qwen is free but slow (180 s timeout seen) |
| Provider fees | Shopify/Razorpay/Shiprocket APIs: no Threadflo-side fee expected for read access — **verify per provider program** (Razorpay Technology Partner, Meta Advanced Access are applications, not purchases) |
| People time | Dominant cost: identity review queue and onboarding support |

## 5. Scaling path (later)
1. More tenants: add worker processes on the same host; then a second host. Leases already support it.
2. Evidence DB growth: move documents from `bytea` to object storage with checksum references; partition `record_observations` by tenant/time.
3. Webhooks: a tiny ingress on the worker host (or a Vercel route that only writes a verified receipt and enqueues) when polling latency becomes a product problem.
4. Managed Postgres for the evidence DB when restore time objectives require it.
5. Hosted GPU only after a vision feature passes evaluation and has paying demand.
