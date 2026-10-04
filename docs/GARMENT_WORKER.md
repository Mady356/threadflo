# Garment execution repair and purchase review

## Optional resident models — October 4

`THREADFLO_PERSISTENT_MODELS=1` enables serial Python model processes in the supervised worker. It is **opt-in**, not enabled by default or suitable for assuming durable residency in a Vercel request. Each process accepts at most eight queued calls, has a 180-second per-call timeout, and is killed on abort, crash or protocol failure. Subsequent work starts a fresh process. Only model weights are cached; SAM predictors are created per image. Restart workers when changing model checkpoints/configuration. Budget host memory for both resident model processes before enabling.

Local protocol tests cover ordered responses, cancellation, crash/restart and already-aborted jobs. A local MPS run of the kurta fixture returned eight proposals twice: first load 27.8 seconds, second load effectively zero. Inference took 26.7 and 109.6 seconds respectively, so **no overall speedup is claimed**. The sandbox CPU run timed out. Hosted worker capacity and full SAM/DINO warm-process validation remain unverified. Set the flag to `0` or omit it to retain one-shot processes.

## Scope and safety — 30 September 2026

Implemented and tested locally. **No remote database, upload, provider call or deployment was performed.** Invoice supplier/transport and other pre-existing changes were preserved. The worker proof was completed before adding the purchase-review integration.

Read-only configuration inspection found Supabase reference `zfxfdnwidxkwbznmnwoy` in `.env.local`. Its project name and environment classification are **unverified**; the word “staging” in an existing UI/environment setting is not approval. No remote project is currently approved.

## Confirmed failure and repair

The old executor used a process-local running-job registry. Importing the job/status module initiated recovery; a different Next.js process could not see the active runner in its own registry, treated the same persisted `processing` job as interrupted and launched it again. Recovery/start consumed attempts and the original runner could still publish afterwards. The reported three-attempt failure in roughly three seconds was therefore unrelated to the 180-second model deadline. A saved fixture containing SAM/DINO output was not evidence that a fresh upload succeeded.

Before: A claims → B imports status/recovery → B cannot find A locally → recovery/start increments attempt → another observer repeats → attempt limit, while A may still compute.

After: A atomically claims token T → heartbeats renew T → B can read but cannot claim before expiry → expiry records one interruption → backoff → one replacement claim U → all writes from T are rejected. Exactly-once physical computation is not promised; safe publication is enforced.

## Ownership invariants

- Migration `031_garment_worker_leases.sql` extends **existing `visual_pipeline_runs`**, the sole garment execution authority. `capture_runs` remains the authorized request/progress facade, not a competing garment executor.
- Claims use a short `FOR UPDATE SKIP LOCKED` transaction and database time. Inference never holds that transaction open.
- Default lease 60 seconds, heartbeat 10 seconds; configurable with `THREADFLO_GARMENT_LEASE_SECONDS` and `THREADFLO_GARMENT_HEARTBEAT_MS`. Renewal must occur at less than half the lease interval. Expired ownership cannot be renewed.
- Each successful claim increments once. Reads, failed races and expiry scheduling do not. Maximum three claims per run; exponential retry delay starts at two seconds. Tenant capacity is at most two active jobs (including recent invoice claims); garment claims are bounded to 60/hour. The legacy invoice function retains its existing separate attempt quota.
- Progress, partial outputs, completion and failures validate token, input key, status and unexpired lease. Canonical-profile import additionally validates the source/component/category snapshot and profile revision in the same transaction.
- Publication operation IDs reconcile a lost completion response without duplicate imports. Raw results live in fenced JSONB output; Python scratch files use unique temporary directories and cannot overwrite another attempt’s result.
- Lease loss aborts child processes and prevents later stages. Database failures do not count as successful renewal. Separate 180-second subprocess deadlines remain unchanged; a 600-second whole-job watchdog prevents hung work renewing forever.
- Status GETs are read-only. Recovery runs only through the worker claim path. No process-global Set is an execution authority.
- Service-role-only RPCs; browser roles cannot claim/renew/publish/read private claim metadata. Existing authorized API routes return progress without tokens.
- Old `lease_protocol=0` records are historical and never silently adopted. Legacy clone/reconciliation no longer copies an unfenced analysis across identities: the authorized fallback enqueues fresh analysis and preserves the source.

## Local verification actually performed

PostgreSQL 17 was missing and installed with Homebrew. A **new isolated** cluster was initialized at `/private/tmp/threadflo-garment-db.33Dfna/data`, listening on loopback port 55439, database `garment_test`. No existing database was reset or used. The bootstrap script refuses a non-empty database and applies actual migration 031 over a minimal prerequisite fixture plus the existing profile CAS function. This is not a full hosted Supabase validation.

The task's temporary Next server and PostgreSQL instance were stopped after verification. Test data/logs and screenshots were retained; existing servers/databases were not stopped. PostgreSQL remains installed. To rerun, start only this explicit cluster with `pg_ctl -D /private/tmp/threadflo-garment-db.33Dfna/data -l /private/tmp/threadflo-garment-db.33Dfna/server.log -o "-h 127.0.0.1 -p 55439 -k /private/tmp/threadflo-garment-db.33Dfna" start`; do not rerun the empty-database bootstrap.

Passed:

- Independent Node OS processes: healthy runner vs recovery; simultaneous claims; heartbeat beyond initial lease; SIGKILL recovery after actual expiry; concurrent recovery; stale renewal, partial, final and error writes; idempotent repeated completion; hung-job deadline; two independent jobs; tenant capacity; tenant-scoped cancellation; denied browser RPCs.
- Actual local HTTP GET polling: five queued reads leave attempts at zero; five processing reads leave attempts at one. No claim token/input returned.
- Existing visual-persistence regression updated to explicit fenced worker publication: original bytes, tenant access, deduplication, partial results, corrections, selected failed-run retry, draft preservation and deliberate legacy non-adoption.
- Visual-decomposition regression: real classical analysis of both fixtures, pending (not missing) capabilities before a runtime check, simulated checked capability failures and isolated descriptor spaces.
- Actual Python capability checks against a deliberately nonexistent checkpoint path: SAM and Qwen report missing files only after checking; installed weights are never moved or modified. Public model failures distinguish timeout, missing/invalid checkpoint, missing runtime and invalid output without exposing internal paths/tracebacks.
- Canonical import: actual kurta model output; early masked-colour suggestion; EXIF/localization abstention; atomic/idempotent import; concurrent human-review CAS; accepted-value preservation; retake rejection; clearing a selection; cross-tenant rejection. No schema expansion.
- Browser: seven tests across capture, real-kurta review and purchase-draft recovery at phone/desktop sizes. Accept, edit, clear and evidence display; no horizontal overflow or runtime overlay. **Capture/API persistence is mocked in these browser tests**, including the real-model-output review fixture. They do not prove signed uploads or hosted workers.
- TypeScript check, optimized Next.js build, capture-contract tests, operations security, inventory and accounting regressions. Targeted lint has no errors; existing project and `<img>` optimization warnings remain.

### Actual kurta result

Fixture `fixtures/visual-decomposition/kurta_front.png`, unchanged bytes. Job `c7edf3f4-e491-4ebb-9b19-c5f193ea0405`, one claim, `needs_review`, about **118,998 ms** end-to-end. Another OS process repeatedly polled and attempted recovery during inference; attempts stayed at one.

| Stage | Observed local timing |
| --- | --- |
| Basic image analysis | ~686 ms |
| SAM initialization / inference (MPS) | 1,566 / 1,456 ms |
| DINO initialization / inference (MPS) | 654 / 95 ms |
| Qwen semantic initialization / inference (MPS) | 51,458 / 50,910 ms |

Claim at 18:30:32 UTC; completion at 18:32:30 UTC. Raw output contained 140 regions; this is **not** an accuracy score. Semantic output included Kurta, Olive green, Green, V-neck, Set-in, Half sleeves, Printed and Along edges. “Half” is visibly wrong for this fixture; “Printed” is questionable. The models are not trusted ground truth.

With the existing kurta region slots, the conservative adapter proposes primary green (preserving “Olive green” wording), secondary green, V-neck and print-like appearance. It abstains on unsupported exact mappings such as Half and Set-in. Profiles lacking a unique compatible logical region get fewer suggestions, not fabricated parts. No elephant/tree identification, material purity, measurements, price or inventory facts are invented.

## Purchase behavior

Adding an item photo saves it, attaches it to the exact profile, then queues analysis automatically. Failure to start analysis leaves the photo and manual entry available. Early colour and detailed model proposals use the same canonical review cards. A configured existing quick provider can also contribute; that remote provider path was **not exercised** here.

Cards show suggested/reviewed status and Accept / Edit / Reject / Clear controls. Batch acceptance requires explicit selections. Corrections become staff observations and reviewed selections; late analysis does not replace them. Saving a purchase does not accept candidates or let OCR/model output post stock/accounts. Technical stages and raw evidence are under “Inspect breakdown”; full-photo evidence is used where precise localization is unavailable.

The React/mobile implementation uses non-overlapping polling, stable callbacks, revision checks, wrapping controls and a single-column review. Photo retakes preserve history but invalidate late imports. Cross-business reuse, catalogue identity merges, automatic draft-profile promotion and new downstream Sales/Intelligence consumers are not enabled by this repair.

## Reproduction commands

Use a newly created empty local database, not a saved project database. The URL adapter rejects non-loopback hosts. Do not point these fixtures at hosted Supabase.

```sh
export THREADFLO_GARMENT_DATABASE_URL=postgresql://127.0.0.1:55439/garment_test
# Only once for a NEW empty database:
node --import tsx scripts/garment-local-db.ts
node --import tsx scripts/garment-lease-tests.ts
node --import tsx scripts/visual-persistence-tests.ts
node --import tsx scripts/visual-decomposition-tests.ts
THREADFLO_VISUAL_DATA=/private/tmp/threadflo-garment-proof npm run test:garment-kurta
npm run test:garment-integration
# Requires isolated Next server with the SAME local DB, remote credentials blank:
THREADFLO_LOCAL_TEST_URL=http://localhost:3019 node --import tsx scripts/garment-poll-tests.ts
```

Kurta proof is intentionally a fresh-run test; use a new isolated store/database for a repeat if the fixed business/input already has a completed run. It must not count cached output as a new model run. Integration uses the recorded local kurta output and emits `/private/tmp/threadflo-kurta-proposed-profile.json` for the browser fixture.

```sh
THREADFLO_LOCAL_E2E=1 PLAYWRIGHT_SKIP_WEBSERVER=1 \
PLAYWRIGHT_BASE_URL=http://localhost:3019 \
PLAYWRIGHT_BROWSERS_PATH=./.playwright-browsers \
npx playwright test e2e/garment-review.spec.ts e2e/capture-v2.spec.ts \
  e2e/purchase-draft-recovery.spec.ts --project=chromium --workers=1
```

## Hosted cutover — proposal only, requires approval

Candidate visible in configuration: **`zfxfdnwidxkwbznmnwoy`**, name/environment unverified. Do not use it unless the owner explicitly designates it, or supplies another non-production reference. Proposed operations after that approval:

1. Verify migrations 016 and 030 and prerequisite history read-only. Stop/drain all legacy web/model runners before enabling the new path. No mass-reset of legacy jobs.
2. Apply **only migration 031** if prerequisites are present; if not, report missing migrations for separate approval. Preserve old records and user corrections.
3. Deploy compatible web code and a separately supervised worker on an approved machine with Node dependencies, Python/PyTorch, the existing SAM/DINO/Qwen model files and private evidence access. A Vercel function is not assumed to provide Mac MPS, local checkpoints or a durable Python process.
4. Supply the approved server environment explicitly (the worker does not load `.env.local` automatically): `node --env-file=/approved/server-only.env --import tsx scripts/garment-worker.ts`. Do not set the local test DB override on hosted workers. Begin with one worker; add a second for the concurrency check.
5. In a designated **test tenant**, upload the supplied kurta once through private signed storage; verify profile attachment, basic/detailed proposals, polling, accepting/editing/clearing, a retake, cancellation and retry. Kill one test worker during a selected test job, then verify expiry recovery and stale-write rejection. Verify denied cross-user/cross-tenant access. Confirm inventory/accounting unchanged.
6. Record test IDs/results and obtain separate production-deployment approval. Deleting test records/assets is a separate scoped cleanup operation, not an automatic mass cleanup.

### Selected failed-job recovery

- Capture: use “Retry saved views” (`POST /api/capture/runs/:id`) on the authorized failed run. Up to three claims; saved bytes and review history remain. Changed sources require analysing the current views, not resurrecting an old run.
- Legacy visual/photo flow: authorized `POST /api/visual-decomposition/jobs` with `{imageId,businessId,retry:true}` reuses saved photo bytes, creates a new run for a selected failure and keeps the historical failed run. Never clear attempts globally.
- Exhausted capture jobs remain manually reviewable and report the limit. No bulk/exhausted-run reset endpoint was introduced.
- Rollback: stop new workers and leave enqueues disabled/manual entry available. Do not restart old unfenced writers against new jobs. Keep migration data/history; plan rollback separately instead of dropping tables or erasing evidence.

Remaining hosted gates: full schema/RLS compatibility, private upload and download, approved worker runtime/device, external quick-provider behavior/usage, real-device camera behavior and representative attribute accuracy. Local PostgreSQL and mocked browser tests do not establish these.
