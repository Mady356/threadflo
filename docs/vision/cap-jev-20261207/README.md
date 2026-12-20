# Frozen cap retrieval → Jev verifier experiment

This is an offline evaluation harness, with no product changes. It starts from the diagnostic checkout at `88f4a5a571c94f104fe0733f04a7310f9af6c80f`, whose source base is `568c5b5cb7600c57352364d7922c2a5afe581d7b` and source protocol is `3daa790bca4d9a652202f73282e9e1c7a1a6256aa675cbda3eb4879b77fcbacd`.

The original artifacts are `/private/tmp/threadflo-cap-study-20261206`; the isolated checkout is `/private/tmp/threadflo-cap-jev-20261207`. The new evidence is `/private/tmp/threadflo-cap-jev-study-20261207` and its frozen verifier protocol is `5f90d5aa2f459cd8dfd3de5623167685593fe0f694b9a80f45adbf9ff1694d0d`.

There are 27 independent pair requests: original top-five candidates for C18, C08 and C29, followed by the 12 original anonymous packet pairs. The frozen 31-photo gallery, original image bytes, scores and ordering are unchanged. Retrieval comparisons use the original pack; anonymous comparisons use the exact packet images, including P012's two same-photo crops. The existing Jev image preparation creates separate metadata-free derivatives; both original and prepared hashes are retained.

The existing v2 prompt, jev-1.14.0 pin and parsing rule are unchanged. Confidence ≥0.5 accepts a recognized relationship unless a returned enough_evidence probability is <0.5. Missing enough_evidence does not force abstention in this parser. The accepted relationships are exact_visual_design, same_design_different_colourway and bespoke_derivative. `different_design` is an explicit rejection; `insufficient_evidence` is a model abstention. Errors and permission blocks are neither. All five live decisions must exist to establish the after-verification suggestion; first accepted in original DINO order wins. Confidence never changes candidate order.

The contract has a visible-motifs proxy and no literal “same decoration visible in both photos?” field. That requested field stays null/unsupported. A same-design relationship alone does not confirm artwork. P003, P006 and P011 receive special occlusion reporting, P008 remains a group scene, and P012 remains a same-photo colour comparison. AI-Amber and AI-Indigo exports are AI development labels from the same model family, used by the separate post-inference evaluator only. No inference path reads their files or notes.

The recorded `offline-final` run has **zero external calls and no live Jev judgments**. No key, enabled experiment switch or pre-existing explicit authorization for external image processing was available. Direct TypeSafe documentation describes experimental image support; constructing a valid-looking request is not proof this account can return an image judgment. The connected gateway's catalog lists Jev input as text only. The baseline-rule replay is stored separately and cannot be counted as Jev evidence. The recommendation for this blocked run is to retain whole-photo DINO alone for now.

## Replay without inference

From the isolated checkout (dependencies are already available):

```sh
node --import tsx scripts/cap_jev/run.ts /private/tmp/threadflo-cap-jev-study-20261207 --run-name offline-replay
python3 scripts/cap_jev/evaluate.py /private/tmp/threadflo-cap-study-20261206 /private/tmp/threadflo-cap-jev-study-20261207 --run-name offline-replay
python3 scripts/cap_jev/verify.py /private/tmp/threadflo-cap-study-20261206 /private/tmp/threadflo-cap-jev-study-20261207
```

For a fresh input freeze, use `node --import tsx scripts/cap_jev/prepare.ts SOURCE_STUDY NEW_OUTPUT`. This always verifies the original cohort identity. UUID asset IDs make a newly generated protocol hash different; use the supplied protocol and request bodies to reproduce this exact freeze. Extract the supplied reviewer archive into `NEW_OUTPUT/reviews` only for post-inference evaluation. Run `baseline.ts SOURCE_STUDY NEW_OUTPUT` for the separate existing-rule replay.

## Real inference, after external-image authorization

The command below was **not run**. It requires the owner's explicit authorization to transfer these images to TypeSafe and a privately configured `TYPESAFE_API_KEY`. Do not add credentials to artifacts or source control.

```sh
THREADFLO_JEV_EXPERIMENT=1 node --import tsx scripts/cap_jev/run.ts /private/tmp/threadflo-cap-jev-study-20261207 --execute --authorize-external-public-images --run-name live-authorized
python3 scripts/cap_jev/evaluate.py /private/tmp/threadflo-cap-study-20261206 /private/tmp/threadflo-cap-jev-study-20261207 --run-name live-authorized
```

Run names cannot overwrite an existing execution. The runner validates the adapter hashes and request semantics before each call, requires the provider-reported model to match the pin, saves each raw HTTP response before parsing, and maintains the adapter's $1 estimated cumulative cost guard. Provider/model failures are stored separately. Credentials are excluded from saved requests.

## Validation

```sh
node --import tsx scripts/cap_jev/tests.ts /private/tmp/threadflo-cap-jev-study-20261207
node --import tsx scripts/jev-design-match-tests.ts
./node_modules/.bin/tsc --noEmit --strict --esModuleInterop --module commonjs --target ES2022 --moduleResolution node --skipLibCheck scripts/cap_jev/*.ts
```

Synthetic responses in tests check adapter transport and policy behavior only; they are never experiment observations. The test output's fixture accuracy is unrelated to the cap experiment.
