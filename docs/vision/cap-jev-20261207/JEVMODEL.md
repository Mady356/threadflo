# JevModel free-tier execution

The owner authorized only public cap images and frozen blinded questions to `jevmodel.org`, with a $0 cash limit. The key was supplied through a private mode-600 file outside Git. The signed-in dashboard showed 100,000 signup tokens before and after the attempts. No payment, recharge, subscription or paid-provider fallback occurred.

The current [pricing page](https://jevmodel.org/pricing/) lists Jev 1.14 images, Box and API access in the free allowance. The [Jev 1.14 page](https://jevmodel.org/jev-1-14/) documents the image-capable endpoint and the `jev-1.14.0` pin. The [API reference](https://jevmodel.org/docs/) limits a request to eight questions. The frozen experiment has eleven.

Execution evidence is in `/private/tmp/threadflo-cap-jev-study-20261207`:

1. `jevmodel-free`: C18 → C08 and C18 → C17 were sent separately with exact frozen request bytes. Both returned HTTP 422 / invalid_request_error because there were eleven questions. No model version, answers or usage was returned.
2. The owner then approved `jevmodel-question-batches/proposal.json` (SHA-256 `b0674d514c280f23c0df7cd7b6ae35288847b01ae9b3c7ef025f4033c58296a5`). It preserves all image bytes, state, model and eleven question definitions, sending eight questions then three. `relationship` and `enough_evidence` remain together. The original parser and thresholds are unchanged, and the runner requires all eleven fields before accepting a comparison.
3. `jevmodel-free-batched`: C18 → C08 batch 1 returned HTTP 402 / payment_required, stating that Jev 1.14 images and Box are unlocked by a paid plan. The runner stopped at the $0 limit. No batch 2 or subsequent comparison was sent. This account's live feature gate contradicts the advertised free image access.

There were three inference-endpoint HTTP submissions, three HTTP errors, zero model judgments, zero model abstentions, no returned usage blocks, zero tokens debited and $0 cash spend. All 27 pairs remain unverified. This is an access failure, not a visual-accuracy measurement. The recommendation is to retain whole-photo DINO alone for now.

`run.ts --provider jevmodel` selects the new provider transport without changing any frozen adapter file. It sends only frozen image/state/question bodies, uses opaque idempotency keys, excludes credentials from logs, saves raw responses before parsing, maintains a free-token ledger and reuses saved comparison slots. It never calls payment endpoints and has no paid-provider fallback. The eight-plus-three grouping is an explicit flag and cannot silently replace the original freeze. No reviewer exports are imported by the transport.

The original raw responses remain unchanged. `diagnosis.json` corrects the runner's initial generic interpretation of HTTP 402 (insufficient balance) to the provider's actual paid-feature entitlement error. Initial derived metadata is preserved alongside the corrected metadata.

Replay the saved run without rebilling:

```sh
cd /private/tmp/threadflo-cap-jev-20261207
node --import tsx scripts/cap_jev/run.ts /private/tmp/threadflo-cap-jev-study-20261207 --provider jevmodel --execute --authorize-external-public-images --free-access /private/tmp/threadflo-cap-jev-study-20261207/jevmodel-free-access.json --question-batches /private/tmp/threadflo-cap-jev-study-20261207/jevmodel-question-batches --authorize-question-batches --run-name jevmodel-free-batched
python3 scripts/cap_jev/evaluate.py /private/tmp/threadflo-cap-study-20261206 /private/tmp/threadflo-cap-jev-study-20261207 --run-name jevmodel-free-batched
```

A fresh live image run requires a change to the provider's free entitlement. The existing $0 authorization does not permit buying the unlock. The private key is not in the checkout or evidence bundle.

Validation:

```sh
node --import tsx scripts/cap_jev/jevmodel-tests.ts /private/tmp/threadflo-cap-jev-study-20261207
node --import tsx scripts/cap_jev/tests.ts /private/tmp/threadflo-cap-jev-study-20261207
./node_modules/.bin/tsc --noEmit --strict --esModuleInterop --module commonjs --target ES2022 --moduleResolution node --skipLibCheck scripts/cap_jev/*.ts
python3 scripts/cap_jev/verify.py /private/tmp/threadflo-cap-study-20261206 /private/tmp/threadflo-cap-jev-study-20261207
```

Test responses are synthetic transport fixtures only. They do not supply model evidence for this experiment.
