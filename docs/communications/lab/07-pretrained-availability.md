# Reading availability in a shop reply

This opt-in synthetic experiment asks what the shop said about the exact variant the customer requested. Each fixture contains one recognized inquiry and its directly linked reply. A statement about stock is a shop claim. It cannot establish actual inventory or a lost sale.

## Results

Pinned baseline `c57feee968e63fc5933baeda922caf8fa3b961c2`. A frozen development set contained 24 English and Roman-Hindi cases and the separately frozen holdout contained 12. Each split balances available, unavailable and unconfirmed. The 36 existing communication-lab regressions cover a different population. The same author constructed both evaluation splits. Neither split samples actual merchant traffic.

| Split and method | Correct | True stockouts found | False stockouts | Uncertain inquiries prematurely resolved |
| --- | ---: | ---: | ---: | ---: |
| Development, baseline | 12/24 | 4/8 | 4 | 4/8 |
| Development, Qwen with exact-answer rule | 23/24 | 8/8 | 0 | 0/8 |
| Holdout, baseline | 3/12 | 0/4 | 0 | 1/4 |
| Holdout, Qwen with exact-answer rule | 10/12 | 4/4 | 1 | 1/4 |

The model-only and hybrid predictions agreed on every case. The exact-answer rule handled one development case and zero holdout cases. The hybrid run reused the identical model-only receipts for the other cases. This is a paired comparison, not a second independent model run. Development errors were inspected before opening the holdout. The prompt, model and routing were frozen before holdout scoring. The candidate file SHA-256 is `abb315f96fb3e42369a3baba0b00cec173aeeec1bfd3b08bd447144e4fd8d42d`.

The holdout errors were H08 and H09. For H08 the model selected “ek piece pada hai” (one piece is there) but left the mint trucker unconfirmed. For H09 it interpreted full pickup slots as an unavailable orange cap. In both cases the evidence excerpt was copied accurately. Correct evidence attribution still needs semantic review. The development miss was D23 (“It's available for dispatch today”), which stayed open. See [case-level results](evidence/availability-qwen-v1.jsonl).

## Implementation and cost

One small local Qwen3-4B-Instruct-2507 GGUF, Q4_K_M, interprets the linked customer question and shop reply. Code supplies numbered verbatim excerpts and accepts only three labels and an existing excerpt. Missing links stay unconfirmed. Certain short complete replies use an exact rule. A synthetic-only receipt cache reuses successful judgments for identical model, runtime, prompt and input. Errors surface separately and can be retried. Each distinct inquiry counts once in the sample report, including inquiries with unknown stock. There is no app runtime dependency on inference.

The optional lab command uses existing inquiry rows, same-conversation explicit replies, and unquoted pairs already linked by the stockout rule. It is intentionally incomplete for unquoted replies. Its five synthetic inquiry rows include Kiran’s open cap, Kiran’s unavailable visor and Rohan’s unavailable cap. The new reader is limited to text availability. Supplier claims, job progress and the other lab insights still use their existing rules.

Local run on six CPU threads: 36 fresh model calls, 7,532 prompt tokens, 403 generated tokens, 102.5 seconds total request time and median 2.49 seconds per call, excluding model download and server startup. External inference fees were $0. At this measured rate, 1,000 uncached pairs take about 0.79 machine-hours if processed serially. Multiply by the actual machine rate, then add idle uptime if hosting a service.

Options considered:
- [Qwen3-4B-Instruct-2507](https://huggingface.co/Qwen/Qwen3-4B-Instruct-2507) offers a local text model with Apache-2.0 weights; the measured results here apply only to the specified quantization and runtime.
- [Gemma 3 4B](https://deepmind.google/models/gemma/gemma-3/) is an alternative for a later text-and-photo experiment. It was not scored.
- [Jev typed questions](https://docs.typesafe.ai/introduction) informed the design. A hosted comparator can ask for a choice among current statuses and an excerpt ID against the same state. Its [listed price](https://typesafe.ai/pricing) is $0.042 per million input tokens with free outputs. At an assumed 250 **Jev-billed** input tokens per pair, 1,000 pairs cost $0.0105. This is a price scenario, not measured Jev token usage or quality. No Jev credentials, calls or credits were used.

## Reproduce

Use the repository's normal Node dependencies. Start a local llama.cpp b7875 server (commit 4fdbc1e4d) with the [frozen model](https://huggingface.co/unsloth/Qwen3-4B-Instruct-2507-GGUF/blob/a06e946bb6b655725eafa393f4a9745d460374c9/Qwen3-4B-Instruct-2507-Q4_K_M.gguf). Verify the GGUF SHA-256 against `3605803b982cb64aead44f6c1b2ae36e3acdb41d8e46c8a94c6533bc4c67e597` before launching the server. The alias identifies that verified file. Run the following from the repo root, using a temporary receipt directory for synthetic text:

```sh
llama-server -m Qwen3-4B-Instruct-2507-Q4_K_M.gguf --alias qwen-3605803b --host 127.0.0.1 --port 18765 -c 2048 -np 1 -t 6 -tb 6
# In a second terminal
node --test scripts/communication-availability/candidate.test.mjs
npm run test:communication-lab
node --import tsx scripts/communication-availability-eval.ts development
node scripts/communication-availability/run.mjs development /tmp/threadflo-synthetic-receipts hybrid
node --import tsx scripts/communication-availability/lab.mjs /tmp/threadflo-synthetic-receipts
```

The scorer also accepts `holdout` and `model`. Both splits have now been scored and can be replayed for verification. Use a new independently labelled set for future model selection. The frozen development and holdout files have SHA-256 digests d2141aaf7494ac739a38fb4a934129a48602e308f8f4fac8eabec75408bc88cc and a43f0406865bfa987f5f34261d4ab0ee0dffbac41cb3bcd0e88650d3b7e6c62d, respectively.
