# Hosted cap classification pilot

## Readiness at the checkpoint

The candidate starts from draft PR #115 at `1a61200d` and its PR #106 base `dab365e5`. The Supabase dashboard identified the staging project as `sfspqwxkkurnajxywekc`. The profile and heartbeat tables exist. The preflight showed the spending-guard table was absent. After a fresh archive and scoped restore rehearsal, both classification migrations were applied and verified on that project. A read-only heartbeat query found zero workers within 90 seconds and a latest heartbeat of 2026-12-11 23:21:21.806 UTC. The staging plan does not include managed backups. The December 12 checkpoint was restored into disposable PostgreSQL for the four affected tables and their data. The two migrations committed together. The budget and receipt tables and scoped claim RPC are present, and the authenticated role cannot execute the RPC. No worker or epoch was activated.

| Component | Readiness | Evidence |
|---|---|---|
| Staging project and database | Operational for inspection and migration | Verified project, fresh checkpoint and scoped migration read-back |
| Photo upload and transactional enqueue | Existing foundation, classification integration untested hosted | Finalization stores the selected originals and enqueues the same durable capture job |
| Documented product and variant binding | Partial | Exact draft-line binding and scoped Passport routes exist. Hosted repeated purchases, supplier collisions and colourway isolation remain open |
| CPU queue and leases | Local SQL verified | Scoped claim, old garment exclusion, wrong tenant/entity, duplicate claim and expired lease |
| Jev classification | Prior development inference and current adapter tests | Current live app path awaits hosted credentials, worker and budget epoch |
| Shared budget | Staging schema verified; live guard untested | Atomic reservation, usage settlement, scoped access and ambiguous-request reconciliation |
| Passport suggestions and correction | Local browser verified | Public-photo fixture displayed Blue and Flat. Black correction survived reload |
| Phone, staff and tenant isolation | Hosted test pending | The 390 px local browser fixture is emulation |
| Latency and operations | Instrumented in part | New capture-to-visible latency and recovery await hosted execution |

## Architecture

```mermaid
flowchart TD
    Staff[Staff browser or phone] -->|Purchase or Item Master| Web[Staging application]
    Staff -->|Signed upload| Photos[Private staging photo storage]
    Web -->|Verify original and finalize| DB[(Staging Postgres)]
    Web -->|Exact photo, profile and tenant| DB
    Worker[Scoped CPU worker] -->|Claim and renew| DB
    Worker -->|Fetch and hash original| Photos
    Worker -->|Reserve prepaid allowance| DB
    Worker -->|Prepared photo and four Choice questions| Jev[TypeSafe Jev 1.14.0]
    Jev -->|Judgments and usage| Worker
    Worker -->|Checkpoint receipt and append proposals| DB
    Web <-->|Read status and append staff reviews| DB
    Staff <-->|Passport and optional suggestions| Web
```

The finalization transaction already handles the automatic durable enqueue. The application tags eligible cap captures for the isolated scope. The worker shares the standard lease and profile revision checks and bypasses SAM, DINO and Qwen. The request cache binds ordered source bytes and prompt version. The profile run additionally binds asset IDs so a same-bytes replacement still has its own evidence link. Commercial identity and accounting stay with their existing routes. Production and founder staging feature flags must stay off for this pilot.

## Deploy and verify

1. Confirm the project ref in the database connection and the application link independently. From the staging dashboard use Connect → Session pooler. Use the existing staging database password at a hidden prompt and make a private current logical dump. Restore it to a disposable PostgreSQL instance matching the dump server family, verify the affected table/RPC definitions and capture counts, and record SHA-256 and restore results without including merchant rows in the report. Supabase database dumps contain storage metadata. Independently verify recoverability of pilot storage objects if they are part of the recovery plan.
2. Read migration history and prerequisites. Apply only the missing scoped migrations to the verified staging database, starting with `20261212083404_visual_classification_readiness.sql`, then `20261212130000_cap_classification_worker_lane.sql`. Use a transaction and stop on errors. Verify RPC roles, budget tables, and the schema cache. Do not run a broad database push against founder staging. Never tear down founder staging to clean up the isolated pilot.
3. Provision a synthetic business, entity, suppliers, products and a non-owner test role. Verify project and tenant isolation before enabling flags. Scope the web preview and worker to the same source commit, business and entity. Set `THREADFLO_PRODUCT_CLASSIFICATION=1`, `THREADFLO_CLASSIFICATION_BUSINESS_ID` and `THREADFLO_CLASSIFICATION_ENTITY_ID` only on the isolated preview and worker. Set `SATVASEEKR_APP_ENV=staging` on both. The worker also requires `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` for the same staging project. Verify a second synthetic tenant cannot view or edit the pilot records.
4. On the worker use the hosting provider’s secret manager for `SUPABASE_SERVICE_ROLE_KEY` and `TYPESAFE_API_KEY`. Set `THREADFLO_CLASSIFICATION_PUBLIC_SHA256S` to the verified original bytes and set `THREADFLO_CLASSIFICATION_BUDGET_EPOCH` to a fresh epoch with a limit below the verified available prepaid balance and the combined $5 ceiling. For initial public-image tests, fund only the reservations needed for the frozen workload. Set `THREADFLO_WORKER_KIND=classification` and `THREADFLO_EXPECTED_SUPABASE_REF=sfspqwxkkurnajxywekc`. Keep the TypeSafe key out of the web preview and client. A dedicated CPU container can build from the repository root using `workers/classification/Dockerfile`. It needs no model checkpoint, GPU or persistent volume. Start with one CPU worker, monitor queue age, then size using measured arrival rates.
5. Before broad testing, verify a fresh classification heartbeat with the target scope, join one real receipt to the exact capture run and review state, and reconcile billed usage. Stop on exhausted budget or unresolved provider authorization. Put the test through the actual staff application on a physical phone and desktop with developer services stopped. Exercise all 20 listed workflows. Record user-visible timing and audit IDs without credentials or signed storage links.
6. End by turning off the isolated preview flag, stopping the worker, and removing temporary hosted credentials and compute. Verify compute and storage spend rates, preserve evidence, and leave synthetic data and history available for inspection.

## Monitor and recover

Use scoped aggregate metrics for queued jobs, oldest queued age, heartbeat age, failed and stale jobs, provider HTTP outcomes, pending holds and observed cost. Distinguish a missing heartbeat from an active lease. Budget availability is limit minus held and settled usage. A stale worker can recover under the same job lease and bounded backoff. A persisted raw receipt can be normalized again without a provider call. For a timed-out or malformed request, keep the reservation and reconcile against provider billing and request ID before permitting a new dispatch. A recorded refusal or unavailable input should leave the original photo usable and never manufacture suggestions. A replaced photo uses the current source and cannot overwrite a staff review. For rollback disable the isolated feature flag and drain or reconcile specific tagged jobs before removing the worker. Preserve receipts and append-only records.

Record upload and attachment through the existing browser outbox timings. Use capture creation to claim for queue wait, worker startup logs for startup, worker output timings for source download and preprocessing, provider call and receipt persistence, and browser status plus Passport render timestamps for visibility. Compute median, p95 and maximum for cold and warm runs separately. Prior staged DINO → Jev matching spent 194–196 seconds in supervised queue setup and 16–21 seconds in the claimed job. The latency of the new lane is still unmeasured.

## Illustrative monthly cost

At $0.042 per million TypeSafe input tokens and free output, an illustrative 12,000-input-token call costs $0.000504. The older development run averaged about 11,300 tokens per call on a different question mix. The figures below assume one request per product and estimate provider usage before discounts or taxes. Replace these numbers with hosted observations before setting retention or capacity.

| Products/month | Estimated Jev usage | Fixed infrastructure |
|---:|---:|---|
| 100 | $0.05 | Existing staging allocation plus chosen CPU hosting. CPU rate unquoted |
| 1,000 | $0.50 | Same baseline if one CPU worker covers traffic |
| 10,000 | $5.04 | CPU capacity, storage and egress depend on measured usage |

No GPU is required by this path. The per-request input ceiling of 65,536 tokens reserves about $0.002753. Storage, network transfer and app hosting are separate. See [TypeSafe pricing](https://typesafe.ai/pricing/).

## Pilot gate

Provision the isolated preview and CPU worker, then complete the 20 hosted workflows, including a signed-in non-owner and physical mobile, before approving the supervised pilot. Production rollout also needs permission for merchant-photo processing, evidence from human-labelled Palitu photos, and an operations owner for cost and incidents. Local fixture and historical research results are engineering evidence only.
