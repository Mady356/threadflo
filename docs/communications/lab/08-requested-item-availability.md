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
