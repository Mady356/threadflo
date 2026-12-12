# Cap visual intelligence 1.1 — draft evidence and implementation

Coverage improves, but broad visual tagging is not reliable enough for automatic use. Keep whole-photo Jev as optional colour/brim proposals. Keep technique, typography, style and other broad associations internal and qualified. Automatic acceptance remains prohibited.

Continues PR #115 at `914bb465e493d5c67e614cba2b27f895aca0f332`; compatible PR #106 update `dab365e510e003792f8e2c82ec5155ea187d8793` was merged into this feature branch as `68cdb688`. No release merge, deployment, hosted migration, merchant processing or production change occurred.

## Dataset and independent reference

- Frozen original baseline: **60 products, 74 photos, 243 TypeSafe requests**, taxonomy 1.0.0; its original `SHA256SUMS` still passes.
- Expansion: 142 licensed candidate photos screened; **48 new source groups, 52 admitted photos**. Together: **108 groups, 126 photos**. Collections without a unique cap, composites, isolated details, uncertain repeat designs and event duplicates were excluded conservatively. Exact source IDs and perceptual near-duplicates of baseline photos were checked.
- New groups are held out by source object; no claim of verified SKU identities or unseen-design separation. Popular branded designs may recur across sources. The usable dataset is a public-photo pilot, not merchant catalogue ground truth.
- Two independent AI contexts reviewed every photo and all **44 non-commercial fields: 11,088 assessments**. Reviewers received random anonymous photos and taxonomy definitions only; no Jev answers, confidence, source captions, prior labels or each other's answers. Values and visibility were separate. Reviewer A left region inventories unresolved; reviewer B supplied approximate decoration regions, so there is no dual-review localization reference.
- Source metadata/catalogue statements, independent AI assessments and future human labels remain distinct. **Human labels: 0.** All 14 supplied commercial fields stay outside image inference.
- The new source roster, prompt/choices, thresholds, cohorts and method rule were frozen before held-out inference and before opening the new AI labels. Packet digests and the label-opening receipt are in the full bundle.

## Original coverage diagnosis

The requested original counts reproduce exactly. The same 57 original evaluation products are used below. “Visible” is a proxy where both independent AI reviewers found the feature visible; it is not human-verified observability. Exact agreement is measured only where both AI reviewers supply the same value; unresolved/disputed references are not counted as errors.

| Attribute | Frozen baseline proposals | v1.1 A proposals | Proposed / both AI-visible | Exact AI agreement / scorable proposals |
|---|---:|---:|---:|---:|
| Closure mechanism | 0/57 | 2/57 | 0/0 | 0/0 |
| Panel count | 1/57 | 6/57 | 1/1 | 1/1 |
| Decoration technique appearance | 1/57 | 15/57 | 15/40 | 2/14 |
| Back construction | 2/57 | 3/57 | 1/7 | 0/1 |
| Crown height | 5/57 | 31/57 | 16/17 | 14/15 |
| Brim shape | 6/57 | 53/57 | 48/49 | 43/48 |
| Visible finish | 9/57 | 53/57 | 51/55 | 34/49 |
| Style associations | 19/57 | 36/57 | 36/56 | 0/27 |

Every one of the **427 baseline abstentions** is accounted for in [the diagnostic CSV](evaluation/baseline-abstention-causes.csv): 119 missing views, 8 resolution limitations, 94 restrictive evidence gates, 47 incomplete option subsets, 116 ambiguous evidence/taxonomy cases, and 43 where prompt formulation cannot be separated from model limitation. No preprocessing defect was established. These are evidence-backed diagnostics and unresolved hypotheses, not a claim to identify every causal mechanism.

The dominant-view gate often discarded a raw model value even when the relevant feature was visible in a three-quarter view. v1.1 asks feature visibility separately and does not require one dominant view label. The original gate and receipts are unchanged.

## Controlled comparison

All 38 suitable enum fields are queried: 30 observable plus 8 inferred associations, with independent binary questions for compatible options and explicit uncertainty. OCR, measured photo attributes and region localization have separate executors; supplied facts are never guessed. All 58 fields are audited and individually reported in [the decision CSV](evaluation/before-after-and-selection.csv).

A: original whole photo, all 126 photos. B: up to 4 documented views, 7 development and2 new held-out groups. C: original plus an existing surface/SAM crop and decorative crop candidate. D: existing SAM/DINO, masked D65 CIELAB and Tesseract 5.5.2. E: fixed specialist/multiview/fallback/conflict rule; no confidence cutoff or held-out tuning. A/C/D/E compare the same 17 development and 13 held-out primary photos; B comparisons are restricted to actual multiview groups. One C case had no usable crop and reused A's exact call.

| Method | Held-out groups | Proposals / all 44 field slots | Exact AI agreement / scored | Incorrect vs AI consensus | Claims both reviewers called hidden/inapplicable |
|---|---:|---:|---:|---:|---:|
| A | 13 | 374/572 | 145/304 | 159 | 3 |
| B | 2 | 63/88 | 28/48 | 20 | 0 |
| C | 13 | 383/572 | 146/308 | 162 | 4 |
| D | 13 | 48/572 | 0/7 | 7 | 2 |
| E | 13 | 369/572 | 147/266 | 119 | 5 |

These aggregates do not rank all models by accuracy: reference visibility and coverage differ, multi-label exact agreement is strict, calculated colours lack a human measurement reference, and B has a smaller cohort. [Per-attribute metrics](evaluation/per-attribute.csv) and [multi-label precision/recall](evaluation/multi-label-comparison.csv) expose those limits.

The crop intervention did not demonstrate a meaningful benefit. E abstained on some disagreements but still produced 119 held-out suggestions contradicting AI consensus and 5 hidden/inapplicable claims. Broad artwork-form tags had 0/31 exact agreements among scorable held-out proposals. Primary colour had 34/41 and brim shape 30/36; these are optional review proposals, not calibrated accuracy or authority to overwrite a verified fact. Crown-height agreement fell from 14/15 on the original57 to 12/23 on new groups, illustrating the need for fresh examples.

Deterministic colours are photo measurements on unverified masks, not physical colour or material claims. Automatic surface selection sometimes selects background; OCR can read background and miss stylized cap text. Cap localization must improve before promoting those outputs. Decoration coverage remains unestablished without a reviewed cap/artwork region; no fabricated geometry or apparent precision is reported as verified coverage.

A separate, prespecified 30-photo Box/presence probe returned 27 complete response contracts and 3 responses with degenerate boxes. All 30 real responses and usage receipts remain saved. **17 explicit-positive valid region proposals** were materialized in canonical component regions/evidence; 3 affected runs remain partial. No failed request was repeated. Reviewer B's boxes are one-AI development evidence only.

## Merchant experience and human review

The revised native [Figma proposal](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7?node-id=3047-66) precedes the editor changes and remains **unapproved**. It reuses the approved Manrope styles, Threadflo buttons and source-frame fills. Approved Purchase and Item Master flows remain intact.

The existing durable photo outbox already saves originals before background processing. The cap summary now displays only useful colour/brim proposals and any already-reviewed facts. Unknown, hidden and inapplicable observations do not appear as positive suggestions. Unreliable artwork/style tags stay internal. Corrections remain optional and append-only. The actual local editor saved a synthetic Grey correction and showed it after reload while retaining the original Blue model answer. [Screenshot](proposals/merchant-correction-reloaded.png). The auxiliary catalogue-colour widget on the anonymous fixture overview requires authentication; no claim is made that the fixture replaces a hosted merchant test.

The full bundle includes an interactive **blinded future-human tool** with zoom, field definitions, visibility, value/note corrections, local persistence and JSON export. It loads no predictions, AI labels or source captions. Engineering QA data was returned to unreviewed and is excluded from labels. [Screenshot](proposals/review-tool-qa.png).

## Intelligence demonstrations

The shared canonical observation projection now includes staff cap facts as well as qualified model observations. Product evidence supplied to existing Ask/creative consumers includes reviewed visual facts. There is no parallel attribute authority or new general-purpose commercial write tool.

A runnable synthetic harness exercises eight read-only examples through this shared consumer: sales/sell-through by colour; returns by style/construction; gross margin by technique; colour/aesthetic trends; pinned-DINO neighbours; creative selection; competitor assortment gaps; and exploratory DINO clusters outside the predefined taxonomy. Every result carries an as-of cutoff, source IDs/provenance, sample size, coverage and uncertainty. All sales, prices, returns, costs and staff-acceptance events are explicitly **synthetic**. They do not measure merchant demand or commercial performance. Similarity does not establish design/variant identity, and public processing rights do not publish an ad or establish marketing clearance.

## Hosted readiness and latency

Shared reservation is implemented in one local SQLite epoch across processes and in service-only PostgreSQL RPCs across hosted jobs. The worker fails closed without `THREADFLO_CLASSIFICATION_BUDGET_EPOCH`. A single funded provider-account epoch must cover this entire authorized experiment; never create a new epoch per worker, job or merchant. Intent plus worst-case input cost is durable before dispatch. Duplicate/cache recovery never repeats a paid request. HTTP errors, crashes and uncertain dispatches retain money until evidence-backed reconciliation; no timeout releases a reservation automatically. A known complete raw response can be normalized after a crash without inference. Direct service-role table writes cannot bypass the budget RPCs.

Tests use 16 concurrent processes for SQLite and real local PostgreSQL, plus duplicates, crashes, raw checkpoints, cache reuse, settlement, failures, uncertain holds and tenant isolation. The migration was generated by the official Supabase CLI, tested locally, and **not applied to hosted staging**.

Merchant-scoped provider/purpose/profile/hash grants, expiry and revocation are prepared. Dispatch still requires the exact public hash allowlist; a grant record alone does not activate merchant processing. Credentials remain server-side. The v1.1 hosted question path is separately opt-in; it is not enabled by this PR.

Actual local adapter preprocessing, inference and persistence timings are separate in [the latency report](evaluation/latency-report.json). The old 3-minute staging delay was dominated by 194–196s queue waits before the supervised runner claimed exact jobs; claimed jobs took 16–21s. The first observed UI time also included manual observation lag. New upload/attach-and-enqueue/result-status timestamps and worker queue/canonical-persistence timings are instrumented, but **fresh hosted upload/queue/UI latency remains unmeasured**. Passing local tests does not demonstrate an always-on hosted service-level target.

## Cost, cleanup and regression evidence

**1178 real Jev calls**, all returned `jev-1.14.0`: 1,148 unique classification calls cover 1,155 frozen slots through 7 cache reuses, plus 30 localization calls. No HTTP failures or unknown dispatches; 3 localization answer-contract errors remain distinct. Provider usage: **13,300,566 input / 2,292,994 output tokens**. New-task estimate: **$0.558624**, based on provider-reported usage at[$0.042/M input, free output](https://typesafe.ai/pricing). Settled request-scoped billing is unavailable; the rounded account movement also includes possible delayed prior usage. No credit purchase or recharge. RunPod spend and rentals: **$0**. Conservative unresolved reservations remain held inside the shared $5 ceiling.

The storage audit removed 21 unused generated build/compiler directories at this checkpoint, preserving active processes, source/uncommitted work, worktrees, required model weights, unique evidence, credentials and all DB/recovery points. The audited six-root allocation went from **66.69 to 58.93 GiB** before adding the new durable evidence bundle. Root-level reduction is about **7.76 GiB**; individual directory sums double-count shared files. See[the cleanup record](evaluation/storage-cleanup.json). `.research-local`, `.threadflo-local`, uncertain dataset/model duplicates and dependency trees are retained for separate owner review.

Full build and TypeScript checks passed, along with original 20 classification checks, new v1.1 invariants, budget/SQL concurrency, Smart Capture recovery, capture contracts/migrations, category protocols, Passport/correction, photo finalization, accounting, Bridge navigation and Zoho regressions. Browser checks verified the local tools and correction reload. Engineering mocks and synthetic staff events are excluded from model metrics.

## Reproduce and remaining Palitu blockers

Full evidence is saved in the ignored local `benchmarks/results/threadflo-cap-visual-v11-20261212` directory and its evidence ZIP. It contains the frozen manifest/requests, source rights and hashes, all 4 independent review packets, original bytes/derived inputs, all raw receipts and IDs, per-observation CSV, profiles, interactive report/tool and reproduction commands. A bundle digest is recorded separately in this directory after packaging. The original ZIPs/baseline and the main checkout's uncommitted work are preserved.

```sh
export RUN=/absolute/path/to/threadflo-cap-visual-v11-20261212
(cd "$RUN" && shasum -a 256 -c SHA256SUMS)
node --import tsx scripts/vision-classification-v11/verify.ts "$RUN" # offline, no key/calls
node --import tsx scripts/vision-classification-v11/normalize.ts "$RUN"
python3 scripts/vision-classification-v11/evaluate.py "$RUN"
node --import tsx scripts/vision-classification-v11/intelligence-demo.ts "$RUN"
python3 scripts/vision-classification-v11/report.py "$RUN"
python3 -m http.server 3158 --bind 127.0.0.1 --directory "$RUN"
```

The new 58-field recommendation is in[the attribute decision table](evaluation/attribute-recommendations.json). No larger automatic-tagging rollout is justified. The next useful Palitu step is a small supervised, **human-labelled** set with views/visibility/boxes and exact product/variant labels, followed by a locked evaluation. Required blockers: explicit external-processing merchant consent (public-only currently enforced), qualified cap/artwork localization/OCR, sufficient labels for each field, shared-budget migration/funding and a measured always-on staging path. Merchant matching/classification accuracy remains unmeasured. DINO retrieval/reranking experiments remain separate from this classification study.
