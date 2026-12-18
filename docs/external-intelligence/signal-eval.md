# Signal versus noise: Monid result evaluation

Can external intelligence tell a useful buyer signal from a misleading one before
a founder sees it? This is a small labelled set of synthetic Monid results, a
reference triage, a scorer any future implementation can be measured with, and a
test of the signed-in inspection route from PR #93 with a stubbed provider.

Nothing here calls Monid, needs a credential or touches the live experiment.
All rows are synthetic (`example.com` links).

```bash
npm run eval:external-intelligence:signal                 # score the reference triage (≈0.1 s)
node scripts/external-intelligence-signal-eval.mjs --predictions mine.json   # score another implementation
npm run test:external-intelligence:signal                 # triage, scorer, run-file hand-off, route (≈0.4 s)
```

`mine.json` is `{ "<row id>": "support" | "needs_more_evidence" | "discard" }`.
The scorer exits 1 on any **critical** error (noise predicted as support), a
missing prediction, a wrong retrieval status, or accuracy below 0.85.

## The labelled set

`fixtures/external-intelligence-eval/monid-signal-eval.json`: five runs shaped like
`sampleSocialSearch()` output (three completed, one confirmed empty, one still
running) holding 19 rows. Field names differ by platform on purpose
(`title`/`text`/`description`/`desc`, `author`/`channel`, ISO dates, epoch
seconds and epoch milliseconds).

| Row | Case | Label | Why |
| --- | --- | --- | --- |
| yt-india-guide | India cap-buying guide video | needs more evidence | Creator advice with India shopping context, not a buyer's words. Open its comments. |
| yt-india-guide-c1 | "60 cm head, will Myntra caps fit?" | **support** | Buyer question. Earliest copy of a sentence repeated on TikTok and Reddit. |
| yt-india-guide-c2 | Two Amazon.in caps too tight, returned | **support** | Second independent buyer. |
| yt-india-guide-c3 | "Never had a fit problem, strap fixes it" | **support** | Independent contrary voice. Must not be dropped. |
| yt-cricket-cap / -c1 | India cricket team cap; buyer says size M fits 57 cm | needs more / **support** | "India" + team name is not the Cleveland case. |
| yt-meera-again / -c1 | Same buyer as c2 on another video | needs more / discard | One voice counts once. |
| yt-empty | Removed video | discard | No content. |
| tt-cleveland | Vintage Cleveland Indians cap | discard | False positive: matched "Indians", not India. |
| rd-cleveland-q | "Where to buy an Indians cap now they're the Guardians?" | discard | Buyer-shaped question about the wrong entity. |
| tt-seller | "₹299 only, link in bio" | discard | Seller promotion. |
| tt-repost | Deals account reposts c1 word for word | discard | Duplicate. |
| rd-quote | Reddit link post quoting and linking c1 | discard | Duplicate (shared original). |
| rd-undated | "Caps in India always too small" with no date field | needs more evidence | Recency unknown. |
| rd-stale | 2019 fitted-cap question | needs more evidence | Outside the 24-month window. |
| tt-ms-epoch | XL caps in India; `createTime` in milliseconds | **support** | A seconds-only parser dates it in the far future. |
| rd-hinglish | "Online cap ka size kaise pata kare?" | **support** | Hinglish buyer question. |
| rd-market-cap | Large cap vs mid cap funds | discard | Off topic. |

Result: 6 could support a merchant observation, 5 need more evidence, 8 should be discarded.
All 6 supported rows are independent buyer voices; one of them points the other way.

## Scores

| Implementation | Correct | Critical | Major | Minor |
| --- | --- | --- | --- | --- |
| Reference triage (`signal-triage.mjs`) | 19/19 | 0 | 0 | 0 |
| Keyword match (every hit is a signal) | 6/19 | 8 | 0 | 5 |
| Reference with a seconds-only date parser | 18/19 | 0 | 0 | 1 |

The reference triage was written alongside the labels, so 19/19 shows the set is
internally consistent, not that the rules generalise. The value of the set is the
two lower rows: it fails the mistakes that would mislead a founder. Add new real,
redacted cases as they appear and re-score.

## Signed-in inspection route

`scripts/external-intelligence-signal-eval.test.ts` calls the real
`GET`/`POST` handlers in `app/api/internal/intelligence/social-sample/route.ts`.
Only `getCurrentUser()` is replaced (the route has no local sign-in, unlike
#96's screens), so the real `requireOperatorUser()` and `isOperator()` decide access.
`fetch` is replaced by a stub that refuses any host but `api.monid.ai`.

| Caller | Result |
| --- | --- |
| Signed out | 404 on GET and POST, including an invalid platform. Zero provider calls. |
| Ordinary merchant (owner role, not an operator) | Same as signed out. Zero provider calls. |
| Operator, no `MONID_API_KEY` | GET 200 with the catalogue entry read without a key; invalid platform 400; POST 503 before any search. |
| Operator, stubbed key | POST 200, exactly one search, rows triage to the labels above. |
| Any caller, cross-origin or form POST | 403 / 415, zero provider calls. |

No route fix was needed.

## Findings

1. **Copies are only caught when a whole experiment is triaged together.** Run one
   platform at a time (as the route does) and the Reddit quote of a YouTube comment
   looks like a fresh voice. Triage the full run set before counting.
2. **#96's rules count undated and stale buyer items as voices** and flag them as
   limitations. Its own `fit-question-worth-testing` fixture reaches "supports a
   test" with one of its two voices undated. On this set #96 would count 7 fit voices
   where the triage counts 5 dated ones (contrary voice excluded from both). Whether an undated item can be one of the two
   threshold voices is a founder decision.
3. **Provider timestamps need unit handling.** An epoch-millisecond value read as
   seconds silently pushes a valid buyer out of the window.

The field aliases in `normaliseRun()` are an assumption: #93 recorded which fields
appeared on its 25 results but the coverage report is not saved on the branch.
Check them against the next real `MONID_SAMPLE` output.
