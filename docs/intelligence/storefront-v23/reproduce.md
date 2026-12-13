# Replaying the comparison

Run from the repository root on Node 24. The recorded checks need no model weights, network access, credentials or native inference libraries.

```sh
node --test scripts/storefront-v2{1,2,3}.test.mjs
node scripts/storefront-v21-replay.mjs
node scripts/storefront-v22-eval.mjs
node scripts/storefront-v23-score.mjs
node scripts/storefront-v23-order.mjs
```

The decision runner receives exactly three numbered records and one shopper question. The answer key is loaded by the scorer alone. The runner emits constrained JSON, evidence digits first and verdict last. The model cannot write data or run tools. Model output and measurements are recorded inputs to replay. Hashes check consistency of prompts and runners and cannot authenticate inference. The first runs used locally verified weights. The decision file records the model filename. For the split GGUF the original V2.2 planner records the first shard hash. Verify both before rerunning.

## Optional inference

Use an isolated checkout with node-llama-cpp 3.22.4. Follow the local dependency setup in [V2.1](../storefront-v21/README.md). Use the same quantization for both model sizes. Leave the two parts of the [7B weights](https://huggingface.co/Qwen/Qwen2.5-7B-Instruct-GGUF/tree/bb5d59e06d9551d752d08b292a50eb208b07ab1f) in one directory. Name the [1.5B weights](https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/blob/main/qwen2.5-1.5b-instruct-q4_k_m.gguf) model.gguf. The original local CPU runs used five threads, a 2,048 token context, greedy decoding, a fresh sequence per case, a 60 second prompt timeout and no retries. The token caps were 100 for planning and 64 for decisions.

```text
6a1a2eb6d15622bf3c96857206351ba97e1af16c30d7a74ee38970e434e9407e  model.gguf
dfce12e3862a5283ccfb88221b48480e58745165de856439950d0f22590580db  qwen2.5-7b-instruct-q4_k_m-00001-of-00002.gguf
539cf93f78e887edea1c04e2d7d8cdaca9d01dae9c9025bcb8accbe29df3d72a  qwen2.5-7b-instruct-q4_k_m-00002-of-00002.gguf
```

After checking local hashes, set WEIGHTS to that directory. New runs write to a fresh directory.

```sh
work=$(mktemp -d)
small="$WEIGHTS/model.gguf"
large="$WEIGHTS/qwen2.5-7b-instruct-q4_k_m-00001-of-00002.gguf"
node scripts/storefront-v23-decide.mjs "$small" "$work/small.json"
node scripts/storefront-v23-decide.mjs "$large" "$work/large.json"
node scripts/storefront-v22-plan.mjs "$large" "$work/large-plans.json"
node scripts/storefront-v23-order.mjs "$large" "$work/rotated.json"
```

The score script reads the committed V2.2 small planning run plus the two decision recordings and large planning run in this folder. In a disposable checkout, copy new recordings into this folder, move the old report aside, run the score script with --record once and repeat the offline checks. Results can vary across machines. The order diagnostic rotates the original third record to the first position and remaps the cited IDs to their original meanings. The same runner is executed with a separate working directory. A change in cited sources means the model selected different text after remapping.
