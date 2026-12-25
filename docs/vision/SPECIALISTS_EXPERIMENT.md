# Specialist vision experiment

Branch: `experiment/vision-specialists`. This is an offline research run. It does not change Item Master, inventory, worker queues, or deployed models. Experiment examples keep `productionEligible: false`. The production trainer still rejects a dataset whose purpose is `research`.

The pattern head is a small multi-label classifier on frozen region features. Its synthetic score is not a border, motif, colour, or saree result. Real saree labels are reported as `NOT_EVALUATED`. A missing DINOv2 checkpoint or a disabled Jev call is `NOT_RUN`. Neither is filled with a substitute accuracy.

## Commands

Generate a seeded fixture, cache features, train the linear head and the small MLP comparison, then write the report:

```bash
PYTHONDONTWRITEBYTECODE=1 .venv-vision/bin/python -m scripts.vision_specialists run \
  --out benchmarks/vision-specialists/keyless --seed 18
```

The same stages separately:

```bash
PYTHONDONTWRITEBYTECODE=1 .venv-vision/bin/python -m scripts.vision_specialists generate \
  --out benchmarks/vision-specialists/synthetic --seed 18

PYTHONDONTWRITEBYTECODE=1 .venv-vision/bin/python -m scripts.vision_specialists features \
  --manifest benchmarks/vision-specialists/synthetic/manifest.json \
  --out benchmarks/vision-specialists/synthetic

PYTHONDONTWRITEBYTECODE=1 .venv-vision/bin/python -m scripts.vision_specialists train \
  --manifest benchmarks/vision-specialists/synthetic/manifest.json \
  --out benchmarks/vision-specialists/synthetic/pattern-head

PYTHONDONTWRITEBYTECODE=1 .venv-vision/bin/python -m scripts.vision_specialists evaluate \
  --manifest benchmarks/vision-specialists/synthetic/manifest.json \
  --out benchmarks/vision-specialists/synthetic
```

Open `benchmarks/vision-specialists/keyless/report.html`. Numbers are in `evaluation.json`. Proposals are in `predictions.jsonl`.

Fashionpedia, after the archives are downloaded into `data/vision-public/fashionpedia`:

```bash
PYTHONDONTWRITEBYTECODE=1 .venv-vision/bin/python -m scripts.vision_specialists import-fashionpedia \
  --root data/vision-public/fashionpedia \
  --out benchmarks/vision-specialists/fashionpedia \
  --permit research
```

Without `--permit research` every photograph is excluded. Validation annotations stay in the test split. A listed textile-pattern name is positive for its mapped class. An unlisted pattern stays `unknown`. Textile finishing, including applique, rivets, and perforation, stays off the pattern labels. DTD is not mapped:

```bash
PYTHONDONTWRITEBYTECODE=1 .venv-vision/bin/python -m scripts.vision_specialists import-dtd \
  --root data/vision-public/dtd \
  --out benchmarks/vision-specialists/dtd
```

Photographic DINO pattern run, after the Fashionpedia archives are present. Validation images are the final test. Training images supply train and development. The head reads pinned DINOv2 features pooled over the dataset’s own masks. Automatic acceptance stays off.

```bash
PYTHONDONTWRITEBYTECODE=1 .venv-vision/bin/python -m scripts.vision_specialists fashionpedia-dino \
  --root data/vision-public/fashionpedia \
  --out benchmarks/vision-specialists/fashionpedia-dino
```

Audit the photographic run without refitting its test file. Unlisted pattern names stay unknown. The sibling-negative scores stay in `frozen-sibling-negative/`.

```bash
PYTHONDONTWRITEBYTECODE=1 .venv-vision/bin/python -m scripts.vision_specialists audit-fashionpedia \
  --root data/vision-public/fashionpedia \
  --out benchmarks/vision-specialists/fashionpedia-dino
```

Checks:

```bash
npm run test:vision-specialists
```

## Downloads

These commands fetch source data. They do not train anything. Archives stay outside Git. The importer records the SHA-256 of the files it reads.

```bash
mkdir -p data/vision-public/fashionpedia
curl --fail --location --retry 3 --continue-at - \
  --output data/vision-public/fashionpedia/val_test2020.zip \
  'https://s3.amazonaws.com/ifashionist-dataset/images/val_test2020.zip'
curl --fail --location --retry 3 --continue-at - \
  --output data/vision-public/fashionpedia/instances_attributes_val2020.json \
  'https://s3.amazonaws.com/ifashionist-dataset/annotations/instances_attributes_val2020.json'
```

The training pair is `train2020.zip` and `instances_attributes_train2020.json` from the same publisher. DTD, if used later, is `https://www.robots.ox.ac.uk/~vgg/data/dtd/download/dtd-r1.0.1.tar.gz`. SimpleCube++ is not part of this run.

## DINOv2

The pinned encoder is `threadflo.dinov2-vits14-384@1.0.0`. Put the approved source tree and checkpoint where `scripts/vision_pretrained.py` expects them, or set `THREADFLO_DINO_SOURCE` and `THREADFLO_DINO_CHECKPOINT`. The checkpoint SHA-256 is `b938bf1bc15cd2ec0feacfe3a1bb553fe8ea9ca46a7e1d8d00217f29aef60cd9`. If either file is missing, colour, import, and the render-statistic head still run. The DINO head is `NOT_RUN`.

## Jev

Leave `THREADFLO_JEV_EXPERIMENT` unset. This experiment does not call TypeSafe and does not invent a Jev score. Live comparison remains the existing adapter in `lib/vision/jev-experiment/`.

## What is still unsupported

Reviewed saree borders, exact motif identity, physical fabric colour, and workmanship are not evaluated. Automatic border localization returns `unsupported`. Rank 1 from motif retrieval is not an acceptance. Automatic pattern acceptance stays off.
