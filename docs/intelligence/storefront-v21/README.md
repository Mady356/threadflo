# Storefront V2.1 local model comparison

This experiment tests reasoning over a fixed browser record. The application, signed-in API, spending grants, Shopify access and merchant permissions remain unchanged. Everything here runs on synthetic data.

## Reproduce

Use the repository root with Node 24. For an offline check with no model dependencies, run

```sh
node --test scripts/storefront-v21.test.mjs
node scripts/storefront-v21-replay.mjs
```

Replay reconstructs capture bytes for the six probes, checks SHA-256 receipts for both sets, verifies the runner hash, reproduces prompt hashes, recomputes audit flags and checks summaries. It cannot authenticate that particular model weights generated an answer. It trusts the recorded model outputs. Re-running inference may vary by hardware.

For a new inference run, use a disposable checkout with Playwright and the optional local runtime. No application dependencies or lockfiles were changed. This run used Playwright 1.66.0, Chromium 141.0.7390.0 via PROBE_CHROMIUM and node-llama-cpp 3.22.4 (CPU, six threads). Supply the [Qwen2.5 1.5B Instruct Q4_K_M GGUF](https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/blob/main/qwen2.5-1.5b-instruct-q4_k_m.gguf) as a local file. The published run used SHA-256 `6a1a2eb6d15622bf3c96857206351ba97e1af16c30d7a74ee38970e434e9407e`.

```sh
npm install --no-save --package-lock=false node-llama-cpp@3.22.4 playwright@1.66.0
# Set GGUF to a local model path. PROBE_CHROMIUM optionally selects a Chromium executable.
work=$(mktemp -d)
node scripts/storefront-v21-probe.mjs "$work/captures"
node scripts/storefront-v21.mjs "$GGUF" "$work/new" "$work/captures"
node scripts/storefront-v21-audit.mjs "$work/new" "$work/captures" > "$work/new.json"
node scripts/storefront-v21.mjs "$GGUF" "$work/dev"
node scripts/storefront-v21-audit.mjs "$work/dev" > "$work/dev.json"
```

The runner refuses existing output directories. Only use trusted synthetic manifests. No API key or provider account is used. Keep weights, dependencies and run directories outside git.

## What is compared

- A is the existing V2 runtime at module hash `106e8f7b…`. For the 24 reused cases the raw records under the V2 final candidate captures are authoritative. Six additional local pages went through the same pinned browser runtime.
- B receives the shopper question and numbered visible page text. C receives those inputs plus a read-only lookup derived from the same text. The lookup recognizes a limited USD option-table layout. Neither model sees A's conclusion, test labels, expected answers or other shops. No model controls navigation.
- C then passes through a separate deterministic review check. The same check runs on B for diagnosis. It checks line bounds, some unsupported numbers, explicit option matches, dollar prices and common stock phrases. Unresolved, invalid and mismatched results are withheld. A clean result still requires review. The check cannot establish semantic completeness, resolve policy exceptions, or detect every contradiction. A conflict on one line can be real even when the two-source check flags it.
- Each inference has a fresh sequence, greedy decoding, 240 output tokens, a 120-second timeout and no retries. Model output is untrusted. Parse errors remain in the denominator. Timings include prompt processing and generation, exclude initial model loading and browser capture, and overlap on CPU during the probe run. They are diagnostic timings only.

See [the case review](review.md), [development outputs](development.json) and [probe captures and outputs](probes.json).

## Recorded result

| Set | Arm | Calls | Parse failures | Withheld | Median ms | p95 ms |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Development | B | 24 | 1 | 24 | 20936 | 28813 |
| Development | C | 24 | 0 | 24 | 17672 | 31034 |
| New probes | B | 6 | 0 | 6 | 6069 | 32050 |
| New probes | C | 6 | 0 | 6 | 6473 | 17753 |

All 59 parsed replies chose an unresolved status, including several factually correct answers. The gate withheld all 60 attempts. This measures the behavior of this particular prompt, model, quantization and review rule. It does not imply zero correct statements or establish superiority of either method. F06 direct hit the output limit. Hosted inference spend was USD 0. Local compute cost was unmeasured. No live merchant calls or writes.
