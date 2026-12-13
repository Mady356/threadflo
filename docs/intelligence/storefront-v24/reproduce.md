# Local verification

Use Node 24.24.0 from the repository root. No model, browser or credentials are needed for the saved replay.

```sh
node --test scripts/storefront-v2{1,2,3,4}.test.mjs
node scripts/storefront-v21-replay.mjs
node scripts/storefront-v22-eval.mjs
node scripts/storefront-v23-score.mjs
node scripts/storefront-v24-score.mjs
```

For a fresh browser walk use Playwright 1.66.0, with Chrome or a local Chromium executable specified through PROBE_CHROMIUM. A Node module resolution hook resolves the V1 engine's extensionless model import to its original TypeScript file. It is removed immediately after loading the engine.

```sh
work=$(mktemp -d)
node scripts/storefront-v24-preview.mjs "$work/preview.json"
node scripts/storefront-v24-demo.mjs "$work/fit-demo.html"
```

The demo is also [checked in](fit-demo.html). Download and open it locally. It uses the V1 renderer in two isolated iframes. It needs no server. The verification run used Chromium 141.0.7390.0. Browser output and the model recordings are inputs to offline replay, which does not authenticate the machine that produced them.

## Optional local inference

Follow [the previous setup](../storefront-v23/reproduce.md) for node-llama-cpp 3.22.4. Use the [8B Q4_K_M file](https://huggingface.co/Qwen/Qwen3-8B-GGUF/blob/7c41481f57cb95916b40956ab2f0b139b296d974/Qwen3-8B-Q4_K_M.gguf) with its original filename. Verify the SHA-256 before loading. The same frozen V2.3 JSON grammar, evidence-first prompt, 64 token cap, 60 second prompt timeout, seed, five CPU threads and three snippets per question apply to both models. There is no additional reasoning pass or model-specific tuning.

```sh
echo "d98cdcbd03e17ce47681435b5150e34c1417f50b5c0019dd560e4882c5745785  $GGUF" | sha256sum -c -
work=$(mktemp -d)
node scripts/storefront-v23-decide.mjs "$GGUF" "$work/q3.json"
node scripts/storefront-v23-order.mjs "$GGUF" "$work/q3-rotated.json"
```

New run files require unused paths. To score them, use a disposable checkout and replace the two recordings under docs/intelligence/storefront-v24. Move the prior report aside, then run the score script with --record and repeat the saved checks. The V2.3 order script uses the original runner with the record order changed from 1,2,3 to 3,1,2. It restores original identities before scoring. New runs may vary with local hardware.
