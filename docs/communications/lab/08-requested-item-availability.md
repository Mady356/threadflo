# Does the stock claim concern the item the customer asked for?

Follow-up to [07](07-pretrained-availability.md). Local and synthetic. This section was committed before either model version read a fresh case.

## Frozen protocol

- Fresh cases: `scripts/fixtures/communication-availability/fresh-pairs.jsonl`, 24 cases in 12 matched pairs, SHA-256 `402abdc2b2ed66a082aee8e4bd6eedd336a5f7316ffe8e94e2ae821024b790fb`. F01–F06 keep the reply and change the requested colour, size or item. F07–F12 keep the question and change what is unavailable. Labels: 8 available, 9 unavailable, 7 unconfirmed.
- The candidate is developed only on the 36 cases already scored in 07 (D01–D24, H01–H12). Its source is committed before the fresh run.
- Both versions use the same weights, runtime, excerpt splitter, exact-answer rule and question text. Each case is scored once, from the first run.
- A case is correct when the status matches the label. Evidence is scored separately: the chosen excerpt must contain one of the labelled supporting spans.
- A genuine stockout found is unavailable predicted as unavailable. A false stockout is anything else predicted as unavailable. A premature closure is an unconfirmed question predicted as available or unavailable. A clear answer left unconfirmed is an available or unavailable label predicted as unconfirmed.
- Keep the candidate only if, on the fresh set, it has more correct cases than the existing reader, no more false stockouts or premature closures, and no fewer genuine stockouts or available items recognized. Otherwise the existing reader stays the default experiment.

The same author wrote the cases and the candidate, so the fresh set is unseen by the model and excluded from prompt runs, but it is not independently labelled.

## Frozen candidate

`scripts/communication-availability/referent.mjs`, SHA-256 `8be699c00b6a73a3148f41d2835f429944ffe76788738d4c6a3d4f8a509bfdd9`. It is committed before its first fresh-case call. It uses the same weights, server, excerpt splitter, attribution gate, exact-answer rule and receipt cache, and makes one call that returns the excerpt, what the excerpt is about (`requested_item`, `different_colour_or_size`, `different_product` or `pickup_delivery_or_packaging`), and the status. Code accepts available or unavailable only when the excerpt is about the requested item. Anything else becomes unconfirmed.

Development on the 36 earlier cases took three prompt versions: 30/36, then 27/36, then 36/36. The first two marked plain negatives ("We don’t have it.") as having no stock statement, so that label was dropped. The prompt names "ek piece pada hai" and "available for dispatch today", which come from H08 and D23, so 36/36 is fit on development data and says nothing about the fresh set.

Reproduction of the existing reader on this machine (llama.cpp b7875, verified GGUF, `-ngl 0`, and again on Metal) matched the recorded v1 output on 35 of 36 cases with identical prompt token counts. D09 ("Blue is available." for a white visor) is now unavailable, a false stockout, where v1 recorded unconfirmed. The fresh comparison runs both versions on the same server.

## Fresh-set results (first run, unedited)

Each version read the 24 fresh cases once on the same local server. Case-level output: [existing](evidence/fresh-existing.jsonl), [candidate](evidence/fresh-candidate.jsonl).

| Measure | Existing reader | Candidate |
| --- | ---: | ---: |
| Correct | 20/24 | 22/24 |
| Correct with an excerpt containing a labelled supporting span | 20/24 | 22/24 |
| Genuine stockouts found | 9/9 | 9/9 |
| False stockouts | 3 | 1 |
| Available items recognized | 7/8 | 8/8 |
| Unconfirmed questions closed prematurely | 3/7 | 2/7 |
| Clear answers left unconfirmed | 1 | 0 |
| Matched pairs entirely right | 8/12: F02 F04 F06 F08 F09 F10 F11 F12 | 10/12: F02 F03 F04 F05 F07 F08 F09 F10 F11 F12 |

Every case where the two versions differ, plus the shared miss:

| Case | Question | Reply | Label | Existing | Candidate |
| --- | --- | --- | --- | --- | --- |
| F06b, **regression** | Brown snapback XL mein hai? | Large mein paanch piece hain. | unconfirmed | unconfirmed | available, "about the requested item", citing the large count |
| F03b, fixed | Do you have the beige bucket hat? | Beige visor zero hai. Beige bucket hat ek bacha hai. | available | unconfirmed, citing the right clause | available |
| F05b, fixed | Is the cream dad cap still there? | The white one is finished. | unconfirmed | unavailable (false stockout) | unconfirmed, other colour |
| F07a, fixed | Do you have the rust cap? | Store pickup is fully booked till Sunday. | unconfirmed | unavailable (false stockout) | unconfirmed, pickup |
| F01b, both wrong | Teal cap hai kya? | Navy khatam ho gaya, maroon ke do piece pade hain. | unconfirmed | unavailable, citing the navy clause | unavailable, "about the requested item", citing the maroon count, which does not support that status |

The only regression is a size the shop never mentioned, read as available from another size's count. That is the same failure as F01b. The referent check catches a claim when the model admits it concerns something else, but not when the model wrongly calls it the requested item. The fixed/regressed split is 3 to 1 on 24 cases, which is too few to be statistically conclusive.

Cost, measured on this Mac (Apple M5, llama.cpp b7875, `-ngl 0`, six threads). There were no exact-rule cases in the fresh set and $0 inference fees.

| | Existing reader | Candidate |
| --- | ---: | ---: |
| Fresh model calls, first run | 24 | 24 |
| Cache hits, first run / replay | 0 / 24 | 0 / 24 |
| Prompt tokens, fresh calls | 5,149 | 7,405 |
| Output tokens, fresh calls | 278 | 676 |
| Median / total latency, fresh calls | 0.83 s / 21.3 s | 1.39 s / 34.3 s |

The replay made zero model calls and reproduced every prediction and excerpt.

## Recommendation

Keep the candidate as the experiment's reader. It meets every condition frozen before the run: more correct cases, fewer false stockouts and premature closures, no lost genuine stockouts, and every available item recognized. It costs about 1.4 times the prompt tokens and 1.6 times the latency. The app and `lab.mjs` still use the existing reader, and nothing here changes runtime behaviour. Before relying on it, score an independently labelled set with more unmentioned-variant cases like F01b and F06b. Jev remains a possible later comparator on the same frozen cases.

## Reproduce

Start the server as in [07](07-pretrained-availability.md), with `-ngl 0`. Then, from the repo root:

```sh
node --test scripts/communication-availability/candidate.test.mjs
npm run test:communication-lab
node scripts/communication-availability/run.mjs fresh-pairs /tmp/threadflo-existing hybrid > existing.jsonl
node scripts/communication-availability/run.mjs fresh-pairs /tmp/threadflo-candidate referent > candidate.jsonl
node scripts/communication-availability/score-fresh.mjs existing.jsonl candidate.jsonl
```

Rerunning the scorer on the committed files reproduces the tables above: `node scripts/communication-availability/score-fresh.mjs docs/communications/lab/evidence/fresh-existing.jsonl docs/communications/lab/evidence/fresh-candidate.jsonl`.
