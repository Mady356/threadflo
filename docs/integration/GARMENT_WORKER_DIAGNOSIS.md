# Garment worker diagnosis

The garment integration gate remains **BLOCKED** at base commit `4367e0cff402768e4b8448490491e7b14fff107e` (PR #36). The earlier 180-second Qwen timeout did not recur in either new run, but the unchanged `colour.primary='green'` assertion failed after a successful semantic stage. No production worker, prompt, generation settings, colour mapping, timeout or assertion was changed.

These are engineering measurements of the checked-in `fixtures/visual-decomposition/kurta_front.png`, SHA256 `0e74c52bf11b48e36858b3f8bcb028c517414006b0bc3e4aad7aebd5934d65f8`. They provide no real-saree accuracy, photographic-condition generalization, employee acceptance, device verification or pilot approval. Empirical testing remains **NOT_RUN** and saree accuracy **NOT_EVALUATED**.

## Actual executions

All commands ran from the isolated release-audit checkout. Python bytecode writes were disabled. Local model/environment symlinks were used read only. The full worker used a newly initialized native PostgreSQL 17 cluster and the existing minimal migration 031 garment fixture, not a hosted database or the complete Supabase schema. Its cluster was stopped and removed afterward.

| Command / boundary | Result | Measurement and scope |
| --- | --- | --- |
| `node --import tsx scripts/garment-worker-diagnosis.ts` | PASS | Actual classical decomposition and canonical mapping, 794.9 ms; generated the identical VISUAL_ONLY request used by the full pipeline |
| `PYTHONDONTWRITEBYTECODE=1 .venv-vision/bin/python scripts/garment-semantic-diagnosis.py --request /private/tmp/threadflo-garment-semantic-request.json --device mps` | PASS execution | Existing 180,000 ms bound; ready, 25,049.6 ms supervisor elapsed / 18,626.2 ms through worker return; valid JSON, zero accepted surface proposals |
| `PYTHONDONTWRITEBYTECODE=1 node --import tsx scripts/garment-worker-integration-diagnosis.ts` | Evidence recorded | Runs the following three original scripts unchanged and captures their individual exit codes. The diagnostic runner exits successfully after recording the integration failure; that is not an integration pass |
| `node --import tsx scripts/garment-local-db.ts` within that disposable cluster | PASS, exit 0 | 251.2 ms; fresh minimal prerequisite schema plus migration 031 |
| `node --import tsx scripts/garment-kurta-local.ts` within that cluster | PASS, exit 0 | Worker `eabd6f9a-439c-421c-866f-9e61902e005f`, one leased attempt, `needs_review`, 53 regions; original script's whole-job duration 101,127 ms |
| Actual SAM2 / DINOv2 stages in that worker | Executed on MPS | SAM2 `needs_review`, init 1,249.4 ms / infer 1,246.8 ms; DINOv2 ready, init 380.1 ms / infer 105.6 ms; no device fallback |
| Actual Qwen stage in that worker | READY | Stage wall time 94,577 ms; reported init 40,840.5 ms / infer 50,118.4 ms; zero accepted surface proposals |
| `node --import tsx scripts/garment-integration-tests.ts` within that cluster | **FAIL, exit 1** | Original line 16 requires a `colour.primary='green'` proposal; none was emitted |
| Later assertions in the same integration script | **NOT_RUN** | The first original assertion stops execution. Fibre exclusion, wrong asset, partial/rotation, import/replay, review CAS, late-result protection, retake fencing, clear projection and tenant-isolation assertions cannot be counted as passed by this run |

The actual JSON reports preserve stage results, per-command stdout/stderr and the original assertion failure: [full pipeline evidence](garment-integration-diagnosis.json), [bounded model trace](garment-semantic-mps-diagnosis.json), [classical mapping evidence](garment-worker-classical-diagnosis.json), and [runtime/resources](garment-worker-environment.json). The inherited Phase 7 timeout remains historical evidence in [phase7-garment-worker-evidence.json](../vision/phase7-garment-worker-evidence.json); it has not been rewritten as a pass.

## Loading, inference and variability

The installed Qwen model is `Qwen/Qwen2-VL-2B-Instruct`, revision `895c3a49bc3fa70a340399125c650a463535e71c`, runtime version `qwen2-vl-2b-surface-v1`. All files in the checked-in semantic manifest were hash verified before the bounded diagnostic. No weights were downloaded or changed. The machine is `Mac17,2`, 16 GiB RAM, 10 logical CPUs; Python 3.13.0, Torch 2.14.0, Transformers 4.57.6, MPS float16. The actual call retains `max_new_tokens=256`, `do_sample=False`, and the existing 128–256 visual-token processor pixel bounds.

The instrumented trace separates imports (4,073.7 ms), processor load (276.9 ms), weight load (9,139.9 ms), device transfer (1,345.5 ms), prefill (950.0 ms), and generation including prefill (3,747.0 ms). It generated 50 tokens, decoded parseable JSON and returned ready. Peak RSS was 2,700,345,344 bytes; observed MPS driver allocation reached 5,573,984,256 bytes against a reported recommended maximum of 12,713,115,648 bytes. Its one-minute host load samples ranged from 2.97 to 3.43 across ten logical CPUs. Supervisor elapsed includes polling and child shutdown; the manifest check was separately 1,872.1 ms. These are different boundaries and must not be added or substituted for job latency.

The uninstrumented full worker was slower in **both loading and inference**, while still completing within 180 seconds. The photo bytes and semantic request were identical to the isolated diagnostic; the request SHA256 was `bc26e5425fae0df5d63e479f54ac24d8c040bc4649c7b3aa4f9f24bee090a223`. Team model/build/dev work was paused for this window, but user processes remained running. The host had substantial compressed memory; an after-run snapshot is recorded separately. This was not exclusive hardware. The diagnostic also adds explicit MPS synchronizations for measurement, so its elapsed time is not an uninstrumented throughput benchmark.

The earlier Phase 7 job reached the fixed 180-second Qwen deadline during concurrent local activity. Its saved result has no phase-level Qwen trace, so **the exact historical stall cannot be assigned to loading, prefill or decoding**. The new loading/inference variance supports environment/runtime sensitivity as a contributor, but does not prove GPU contention, a Torch/Transformers defect, or a specific prior cause. Neither increasing the deadline nor claiming a fixed latency is justified. No CPU comparison, dependency change, model swap, persistent-model activation or production tuning was performed.

## Why green is absent even when Qwen is ready

The failure is reproducible without executing Qwen. The current surface decomposition yields brown, beige, black and green palette candidates with coverages about 48.40%, 21.41%, 5.93% and 22.14%. The fixture visibly contains the garment, room background, skin and decoration; surface candidates are not verified product-component assignments.

`garmentMapping` immediately selects `surfaceMapping` whenever `surfaceAnalysis` exists (`lib/smart-capture/garment-mapping.ts:11`). `surfaceMapping` emits `colour.primary` only when all observed palette candidates have one unique family; for several families it emits one `colour.secondary` array (`lib/smart-capture/surface-mapping.ts:20–25`). This image therefore emits `colour.secondary=[brown,beige,black,green]` and no primary colour. The actual complete-worker mapping matches the classical-only mapping.

The VISUAL_ONLY Qwen vocabulary has category, motif family, arrangement, neutral region, role and relationship attributes, with **no colour attribute** (`lib/visual-decomposition/visual-only.ts:5–11`). Its accepted interpretations become hypotheses and relationships, not a new product-primary colour association. Zero accepted proposals is not proof that the model explicitly abstained: free text is discarded and structural rejection details were not retained. It is sufficient to show that successful model execution does not repair this colour mapping contract.

History also narrows the regression boundary. The multiple-family-to-secondary policy and `surfaceAnalysis` dispatch already exist in `d34b2cd` (surface-first foundation); the green assertion predates them in `b1cabcd`. The policy is not a new Phase 7 worker change. No historic successful integration run at that transition was reconstructed, so this report does not assign an unverified first failing commit.

## Correction and release decision

No output-changing correction is justified by this single fixture. Choosing green because it is the expected test value, selecting the largest palette (which is brown here), reverting to a legacy mapper, changing the fixture, adding colour to the model prompt, or weakening the assertion would conceal the unresolved product-to-surface association. The assertion remains intact.

The smallest evidence-based next implementation is a narrowly scoped, provenance-preserving association between a reviewed product/component region and its palette, followed by the original test and independent mixed-background examples. Until that association is defined and verified, primary colour must remain unconfirmed. This report does not implement that broader semantic contract change or declare it validated.

For runtime diagnosis, keep the existing timeout. Use the bounded diagnostic to collect loading/prefill/decode evidence on the intended worker host before any scheduling, memory or dependency adjustment. The current measurements establish that Qwen can execute on this local MPS environment; they do not establish reliable production latency or explain the exact old timeout.

The release outcome is therefore **BLOCKED: original primary-green integration contract unresolved; later integration assertions not reached; worker latency reliability not established**. No feature flags, deployment, hosted data, training, accepted attributes, real-garment empirical status or pilot state changed.
