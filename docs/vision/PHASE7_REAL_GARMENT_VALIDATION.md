# Phase 7 — independent real-garment validation and pilot readiness

Work date: 23 November 2026, America/Los_Angeles. Machine evidence uses UTC. Branch: `codex/vision-phase7-real-garment-validation`; [draft PR #36](https://github.com/Mady356/threadflo/pull/36) targets `integration/vision-p1-5-p1-6`. Isolated checkout `/private/tmp/threadflo-phase7`. This is engineering implementation and acceptance work. No original PR was merged or changed, hosted migration applied, deployed flag enabled, merchant photograph accessed or live commercial record modified.

## Decision and scope

**Controlled pilot: NO-GO. Production activation: NO-GO.** Real-saree empirical evaluation is **NOT RUN**. The research state remains **NOT_EVALUATED — insufficient independently reviewed real-garment evidence**. Engineering fixtures and actual worker timings do not approve the model or start a merchant pilot.

Phase 7 adds a dedicated blinded human-review path, append-only review/exposure/adjudication and processing-authorization evidence, a dataset publication protocol with frozen holdout membership, per-attempt model-only timing, and explicit retrieval denominators and uncertainty. It reuses the existing identity catalogue, capture sources, reference gallery, split registry, manifest/report store, worker queue and Passport review. The Sales companion work closes the PR #35 ready-piece selection gap and corrects unit classification without replacing Sales V2.

## Base and verified source heads

All remote branch heads were fetched into the isolated clone before implementation. The complete all-branch migration inventory contained 151 unique filenames. None of the four newly reserved versions below was already present. GitHub metadata and fetched commits agreed:

| PR | Head | Role |
|---|---|---|
| [#16](https://github.com/Mady356/threadflo/pull/16) | `b00abafeb7e50a71df40ea16f20dfeb7e405d15c` | Superseded reference only; migration, order tables, UI and wrapper excluded |
| [#29](https://github.com/Mady356/threadflo/pull/29) | `678ea0227d73fbc510e61c5465f2fb6d161c8c82` | Authoritative Sales V2 |
| [#30](https://github.com/Mady356/threadflo/pull/30) | `3733494a82dbd3ad431bbf8a3058aad5f9ea5e2e` | Phase 6B Passport promotion |
| [#31](https://github.com/Mady356/threadflo/pull/31) | `ce8e02c23525da857f01901c1aa967c8ccbe2ac2` | Phase 5B verified evaluation |
| [#32](https://github.com/Mady356/threadflo/pull/32) | `60ddbc634603be1fe05ad645de2a4bb71ba31d99` | Consolidated Vision corrections |
| [#34](https://github.com/Mady356/threadflo/pull/34) | `d7ab9fb8c49d8166300717f6a8438544bedad3ca` | Selected base: contains #32 plus Purchase, Production, Sales V2, search-path and snapshot fixes, and security baseline |
| [#35](https://github.com/Mady356/threadflo/pull/35) | `5344381b8c976ce0765ae44dc52c4ae00e10fc2b` | Cherry-picked with `-x` as `b04b7d5`; all scripts retained |

The new branch composes PR #35 with PR #34 without updating either original branch. It deliberately does not start from the older Phase 5B branch. The Brain's current Shared Rules, Sales, Engineering and Research records were read. Shape identity remains separate from colour, repeat arrangement, SKU and physical-piece identity. Explicit task restrictions control this implementation.

## Architecture retained

| Existing phase | Contract retained |
|---|---|
| 1–2 | Product-scoped capture sessions, saved original photographs, generation/version/hash pins, orientation-aware human regions |
| 3A–3B | Evidence-only specialists, pinned DINOv2 ViT-S/14 384-dimensional features, reviewed live-source gallery, immutable snapshots, uncalibrated cosine ranking |
| 4 | Existing canonical motif identities, aliases, associations, merge/split history and source revocation |
| 5A–5B | Family split registry, immutable manifests/reports, trusted server recomputation, source/identity/worker evidence digest, research approval refused |
| 6A | Human-approved product binding and scoped read-only commercial projections |
| 6B | Independent authorized Passport approver, exact document/revision validation, compensating correction and provenance history |

## Changed files and evidence

The [complete source-file manifest](phase7-source-changes.json) compares the tested engineering commit with PR #34. Sales changes stay in the existing fulfilment component, Sales API/server adapter and shared unit classifier. Vision changes add the blind page/review panel, two scoped API/server adapters, existing evaluation metrics, and the existing Python/TypeScript worker publication path. No dependency or lockfile change is required. Five added migrations comprise the unchanged PR #35 guard and four new additive contracts listed below; the security baseline remains byte-identical.

The [test ledger](PHASE7_TEST_REPORT.md), [raw logs](phase7-evidence/), [migration inventory](phase7-migration-inventory.json), [review screenshots](phase7-review/evidence.json) and [Sales screenshots](../sales-v2/evidence/phase7-barcode/evidence.json) make the result reviewable. The tested engineering commit is `17372ef04a97c90643db94f624f9136066b80d7a`; later documentation commits only package its results.

## Independent review contract

`/purchase/motif-identities/blind?entity=…` is a dedicated blind-only screen. Before commitment it requests only an eligible crop roster, opaque reference/revision and crop geometry/asset. It does not fetch the identity catalogue, associated label or similarity suggestion. The reviewer enters their own known identity name, or records novel, uncertain or cannot-assess; an identity name is resolved against the existing confirmed catalogue only after submission. No identity is automatically accepted or created.

The server supplies the authenticated actor and role; the database records clock time, source pins, session, reviewer, decision and actual tracked exposure. Caller independence, visibility, identity IDs and timestamps cannot establish independence. Normal catalogue reads, similarity retrievals and human-facing review-history reads record exposure before returning their labels/suggestions. Exposure is conservatively photograph-wide. Prior legacy decisions by the same reviewer also prevent independent eligibility. Historical reviews remain `unrecorded`.

This proves blindness within the instrumented workflow. It cannot prove that a person has never seen the garment, an exported label or a suggestion outside Threadflo, or passively viewed the old pre-instrumentation interface. The evaluation protocol therefore requires reviewers who have not encountered the labels, separate accounts, a controlled assignment and an explicit owner record of that separation. A recorded blind decision is provenance, not proof against human misrepresentation.

Each review and adjudication is append-only. Disagreeing latest reviewers block eligibility. A different authorized adjudicator must select an existing independent judgment with a rationale and the complete expected decision roster. New disagreement invalidates that adjudication. Photograph/region/reference changes, removal, or identity revision/merge/split invalidate current eligibility while retaining every original decision.

## Real-garment dataset protocol

The evaluation dataset API records accountable source authorization or revocation, business/branch, garment source identifier and description, authorization reference, photograph/region pins, canonical identity, design family and photographic condition. These are owner declarations; software does not invent consent. Authorization for supervised evaluation explicitly does not authorize training.

Publication reuses `vision_eval_manifests` and the Phase 5B split registry. SQL reloads source/review evidence rather than accepting caller labels. The same photograph/hash and related garment/crop lineage must not span development, validation and holdout. Family assignments remain frozen. Individual holdout identity, photograph, reference/revision, vector and label pins cannot be dropped or rewritten on republish. Revoked, unavailable and difficult items stay in the roster as exclusions; a client cannot silently omit them. Fixture and real-garment source classes remain visible.

For real acceptance, obtain authorized, independently reviewed photographs spanning lighting, colour, scale, spacing, arrangement, visually similar drawings, blur/partial visibility and unseen motifs. At least 30 assessable holdout items across five families is a necessary floor; it is not commercial validation. Use representative source garments and report sample selection and exclusions. No real dataset or reviewers were supplied here: actual composition, independent holdout and real retrieval measurements are **NOT RUN**.

## Evaluation and uncertainty

The trusted Phase 5B path reloads the immutable roster, current source eligibility and actual stored retrieval. Missing/failed worker execution is unavailable evidence; an empty completed ranking is an abstention. An unresolved ranking remains counted and has its own rate. Reports record Recall@1, Recall@K, false resolved-identity matches, novel-motif abstention, unresolved rate, exclusion rate and assessable coverage, with denominators, design-family and photographic-condition breakdowns and descriptive Wilson 95% intervals. Correlated garment/family observations do not justify treating these intervals as commercial generalization bounds.

Cosine remains an uncalibrated ranking score. No confidence probability or model accuracy is displayed as verified. Immutable reports preserve the exact review, identity, source, ranking and worker evidence digest. A privileged server/report writer remains trusted to calculate metrics; the SQL report RPC is not an independent attestation of arbitrary submitted scores. `record_promotion` and the human research gate remain unchanged and refuse approval.

## Worker latency specification and measurements

The existing Python worker records UTC start/end and monotonic `perf_counter_ns` elapsed time around only the frozen model forward pass, synchronizing the selected accelerator before/after. Loading, preprocessing, crop construction, host-to-device transfer, IPC and queue waiting are excluded. The measurement pins model/version, checkpoint digest, preprocessing, crop recipe, feature dimension, device, execution UUID, exact job and attempt, status and sanitized error. Failed execution has failed/unavailable evidence and no successful feature substitute; retries preserve earlier evidence. Missing timing remains null/unavailable.

An additive trigger appends measurements to `vision_model_execution_evidence` during the existing leased publication. Evaluation requires the persisted record to match the exact job output. UPDATE, DELETE, TRUNCATE and direct service-role insertion are refused. This is trusted worker instrumentation, not external hardware attestation.

Actual engineering measurements are in [phase7-worker-fixture-measurement.json](phase7-worker-fixture-measurement.json), [phase7-native-worker-measurement.json](phase7-native-worker-measurement.json), and [explicit-CPU native retry](phase7-native-worker-cpu-measurement.json) (57.038 ms model-only; 3ms observed first enqueue-to-claim, reported separately). A checked-in kurta fixture produced a synchronized CPU forward duration of 144.447 ms (4,992 ms subprocess wall time); a separate native leased retry measured a cold/contended MPS forward at 11,190.597 ms. Different devices and cold states make those values unsuitable for an accelerator comparison or SLA. Neither is real-saree accuracy.

## Migration and permission posture

Canonical order is all 118 numbered migrations, the existing 18 Purchase/Production/Sales timestamped migrations, then:

1. `20261123220000_sales_v2_order_link_guards.sql` (PR #35).
2. `20261123221000_sales_v2_unit_vocabulary.sql`.
3. `20261123222000_sales_v2_ready_barcode_lookup.sql`.
4. `20261123223000_vision_independent_review_dataset.sql`.
5. `20261123224000_vision_worker_execution_evidence.sql`.
6. `20261123235900_security_client_role_baseline.sql`.

Total: **142 migrations, 118 numbered + 24 timestamped**. The [complete ordered inventory](phase7-migration-inventory.json) records every filename and SHA256. Historical files are compared byte-for-byte with PR #34. Each version is unique; Sales A's migration is absent. The full native PostgreSQL 17 harness models Supabase roles/default grants, auth/storage scaffolding and pgcrypto in `extensions`. Its legacy pgvector column is represented by a `real[]` domain because pgvector is not installed locally; Vision 3B uses JSON vectors. This is an explicit local compatibility limit, not a claim of a full hosted Supabase stack.

New evidence tables have RLS/default deny and service-role reads only; mutations go through scoped functions. New functions are revoked from PUBLIC/anon/authenticated, private wrappers are also revoked from service_role. The security baseline still prevents client execution of `apply_stock_delta`, denies both owner-rights views, and leaves no client-readable public table without RLS. Existing invoice wrappers and locks remain intact. Read-only production catalog verification **FAILS**: anon/authenticated can execute SECURITY DEFINER `apply_stock_delta` and SELECT both owner-rights stock views; the views have no security-invoker option. No client-readable table without RLS was found. Production is PostgreSQL 17.6 with16 recorded migration-history entries and latest version `20261119065544`; this is a different history from the local canonical chain and must not be reset or blindly replayed. Staging returned empty advisors but its direct catalog probe was inaccessible, so staging is **BLOCKED**, not cleared. [Target metadata evidence](phase7-target-security-evidence.json) records the exact read-only findings. No privileged function was invoked and no business rows or photos were read. The historical S1/S2 production exposure is now an observed P0 rollout blocker; no hosted remediation is authorized here. Relevant [view remediation](https://supabase.com/docs/guides/database/database-linter?lint=0010_security_definer_view) and [privileged-function remediation](https://supabase.com/docs/guides/database/database-linter?lint=0028_anon_security_definer_function_executable) require separately authorized, target-specific execution.

## Operational acceptance and performance

Sales barcode lookup is read-only, exact and branch/business scoped, returns no cost, and refuses ambiguous shared codes, wrong variants, Source lines, held/sold/invalid pieces and stale reservation attempts. A valid piece beyond the 200-row list continues through the existing reserve and invoice commands. Native concurrency and invalid-operation snapshots prove atomic refusal; Migration tests preserve complete-row hashes across 277 pre-existing public tables, with populated order/stock/reservation/issued invoice/allocation/receipt witnesses; the final Vision review journey preserves complete-row hashes across 96 commercial tables. Source/history evidence and existing invoices are not rewritten.

Native gallery measurements with 10/200/2,000 eligible synthetic vectors and a separate query photograph are in [phase7-scale-evidence.json](phase7-scale-evidence.json). At 2,000: publication 5,536 ms; four retrievals 5,768/2,340/5,654/4,725 ms; four concurrent database queries 5,573 ms; revoked-source recheck 16 ms. These ran on a contended laptop during other compilation. They measure the actual SQL and do not establish hosted API p95, realistic multi-user throughput or production latency. The smallest next performance step is a quiet, repeated target-environment run with EXPLAIN/BUFFERS, a stated pilot timeout budget and the real gallery distribution. Retain the existing gallery architecture; optimize only the measured query/eligibility hot path if that budget is exceeded.

## Test ledger

The final exact-command ledger and separate database/API/browser outcomes are maintained in [PHASE7_TEST_REPORT.md](PHASE7_TEST_REPORT.md). Earlier PR #34 signed-in hosted evidence is historical, not rerun here. The current development actor adapter plus native SQL tests are not Supabase JWT/Storage acceptance. Hardware-backed camera capture and the complete current signed-in capture→gallery→identity→product→Passport employee journey remain **BLOCKED/NOT RUN**.

The broader actual kurta worker check completed one leased job in 196.241s with SAM2/DINO evidence preserved, but its semantic stage reached the existing 180s Qwen timeout. `test:garment-integration` then failed its original `colour.primary=green` assertion; later assertions did not run. This is a retained operational/model fixture failure, not real-garment validation or a reason to weaken the assertion. [Evidence](phase7-garment-worker-evidence.json).

## Pilot safeguards and remaining work

| Priority | Gate | State |
|---|---|---|
| P0 | Production S1/S2 confirmed by read-only catalog: client-executable privileged stock function and client-readable owner-rights stock views | FAIL; separately authorized incident remediation required. Staging direct verification BLOCKED |
| P1 | Resolve known connected-Sales `customer_scope_denied` failure (reproduced unchanged on PR #29) without weakening assertions | Open baseline failure |
| P1 | Owner-approved migration plan for actual target history, backups and review of all new privileged contracts | Not approved/applied |
| P1 | Authorized representative real-garment dataset, independent reviewers, frozen 30/5 minimum and empirical evaluation | NOT RUN |
| P1 | Real signed-in roles, full employee correction journey and hardware-backed camera capture | BLOCKED/NOT RUN |
| P1 | Quiet target performance/load, queue recovery, monitoring, failure alerts, rollback/disable rehearsal | Local engineering only; target acceptance open |
| P2 | Full visual-state/device coverage and actual scanner/camera hardware | Representative browser coverage only |
| P3 | Additional calibrated model research or retrieval architecture changes | Separate decision; no approval here |

The owner must separately authorize the pilot and its photographs, personnel, environment, duration and stop criteria. Keep human identity confirmation, product linking and a different Passport approver mandatory. No auto acceptance, attribute promotion, price/stock/money change, Purchase/Sales posting, training, research approval or deployed-flag activation is enabled. Monitor job status, measured duration, missing measurements, retries and failed evidence. Correction is append-only review/adjudication or existing Passport compensation. Rollback first disables the relevant flags and stops worker claims; preserve historical evidence and the security baseline, and restore operational data only through an approved backup plan. Never restore insecure grants as a feature rollback.

| Readiness dimension | Decision |
|---|---|
| Sales V2 six-guarantee parity | Engineering PASS, bounded by the documented local actor/fixture environment |
| Consolidated integration | CONDITIONAL; baseline connected-Sales and target acceptance gates remain |
| Migration compatibility | Local PostgreSQL 17 PASS; actual hosted history/pgvector posture unverified |
| Authenticated fulfilment | Local HTTP/native database acceptance; hosted JWT acceptance BLOCKED |
| Controlled pilot | NO-GO |
| Production activation | NO-GO |
