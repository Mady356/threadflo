# Public cap experiment

Offline diagnostic code for the public cap pack supplied on 6 December 2026.

The isolated branch starts from reviewed integrated candidate `568c5b5cb7600c57352364d7922c2a5afe581d7b`. That commit includes cap-v0, fingerprint v1, V6 crop diagnostics, the Jev experiment and the standalone model worker. It is 36 commits ahead of the retrieved `codex/threadflo-pilot-rc` tip, with the same release ancestry. The experiment changes scripts and manifests only.

`input-manifest.json` preserves the supplied public source metadata and packaged hashes. `protocol.json` freezes 31 single-photo query/gallery entries, five group/collage exclusions, duplicate checks, views and assistant-marked crop controls before scoring. The source groups and proposed mates remain development hypotheses. No independent human labels are asserted by these files.

## Reproduce

Use the repository Node dependencies, existing pinned SAM/DINO checkpoints and a Python environment matching `workers/ai/requirements.txt` plus the existing vision benchmark dependencies. The measured environment was Python 3.13.0 on arm64 macOS, Torch 2.14.0, torchvision 0.29.0, NumPy 2.5.3, SciPy 1.18.1, Pillow 12.3.0 and scikit-learn 1.9.1. No model download or provider call is part of the experiment.

Keep the archive, public images and outputs in a separate local directory. The commands assume the supplied archive has been unpacked into `$STUDY_ROOT/pack`. Save this frozen protocol to `$STUDY_ROOT/results/protocol.json` to replay the same cohort. A new cohort should use a new study root and run the freeze phase before inference.

```sh
python -m scripts.cap_diagnostics.sources "$STUDY_ROOT/pack"
python -m scripts.cap_diagnostics freeze --root "$STUDY_ROOT"

HF_HUB_OFFLINE=1 TRANSFORMERS_OFFLINE=1 THREADFLO_VISION_DEVICE=cpu \
  python -m scripts.cap_diagnostics run --root "$STUDY_ROOT"
HF_HUB_OFFLINE=1 TRANSFORMERS_OFFLINE=1 THREADFLO_VISION_DEVICE=cpu \
  python -m scripts.cap_diagnostics diagnose --root "$STUDY_ROOT"

node --import tsx scripts/cap_diagnostics/verifier.ts "$STUDY_ROOT"
python -m scripts.cap_diagnostics review --root "$STUDY_ROOT"
python -m scripts.cap_diagnostics report --root "$STUDY_ROOT"

HF_HUB_OFFLINE=1 TRANSFORMERS_OFFLINE=1 THREADFLO_VISION_DEVICE=mps \
  node --import tsx scripts/cap_diagnostics/runtime.ts "$STUDY_ROOT" runtime-controlled
python -m scripts.cap_diagnostics.record "$STUDY_ROOT" --archive "$CAP_ARCHIVE"
```

The optional `sources --originals DIRECTORY` command obtains only the supplied public Wikimedia original URLs, with bounded size and time. It uses the system HTTPS trust store. Preserve failures and rate limits. The report records which full originals were actually verified. A packaged publisher preview does not establish full-original native detail.

The existing benchmark dense-feature adapter writes under `benchmarks/cache`. In an isolated worktree, point the ignored `benchmarks` path at an external scratch directory before running. Original pixels and generated crops stay outside Git and CI artifacts.

## Read the outputs

- `results/decision-memo.md` records measured decisions and limitations.
- `results/ranked-results.html`, CSV and JSON expose full per-query rankings and unavailable evidence.
- `results/query-diagnostics.json` adds provisional lookalike positions and the files used as evidence.
- `results/crop-provenance.json` links crops to their source hash, view, parent, working coordinates and full-original coordinates where available.
- `results/blind-review-packet.zip` contains the anonymous review page, export controls, blank label template and credits. Keep the separate key hidden from reviewers.
- `runtime-controlled/measurements.json` records each cold/persistent invocation on three distinct photos and a repeat.
- `results/commands-and-versions.md`, `environment.json` and `versions.json` record execution identity.

Appearance retrieval, decoration retrieval, repeated-motif gates and verifier output remain separate. Automatic contrast candidates carry no semantic decoration authority. C32 is a same-scene diagnostic and is excluded from independent-photo metrics. Natural lighting, commercial colourways, independently reviewed no-match cases and real verifier accuracy require additional ground truth.

## Checks

```sh
THREADFLO_CAP_STUDY="$STUDY_ROOT" HF_HUB_OFFLINE=1 TRANSFORMERS_OFFLINE=1 \
  python -m scripts.cap_diagnostics.tests
python -m unittest scripts.vision_benchmark.fingerprint_tests \
  scripts.vision_benchmark.motif_v6_tests scripts.vision_benchmark.quality_tests
node --import tsx scripts/jev-design-match-tests.ts
```

Create the ignored `benchmarks/results` scratch directory before the legacy fingerprint review tests. Human review time, correction frequency, database queue waiting and billed compute cost require their own measurements. The local review page was exercised in Chromium at desktop and phone sizes, including box drawing, independent-review export, and result filtering. The Browser plugin was unavailable, so the checks used regular Playwright.
