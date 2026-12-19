# External Intelligence synthetic fixtures

Every file here is **synthetic demo evidence** (`"evidence_class": "synthetic_demo"`).
Authors, comments and links are invented; links point at `example.com` so nobody
mistakes them for real posts. They exercise the evidence rules in
`lib/intelligence/external-research/rules.ts` and drive the local demo.

| File | Case | Expected outcome |
| --- | --- | --- |
| `fit-question-worth-testing.json` | Two dated independent buyers report cap-fit problems; a verified page omits head size; one undated Reddit buyer (shown, not counted), one repost, one creator claim, one contrary buyer, one Cleveland Indians false positive | `fit`: supports proposing a test |
| `dismissed-after-dedup.json` | Four "colour fades" mentions are one comment, its repost, a quote of it and the same author again | `colour_fastness`: lead (1 voice), founder dismisses |
| `too-little-evidence.json` | YouTube retrieval failed, Reddit empty, TikTok returned only a Cleveland Indians cap, an undated creator guide; catalogue check unverified | insufficient, coverage unknown |

Field shapes follow the Monid fields recorded in PR #93 (title/text, author,
URL, optional timestamps). Real experiment output must use
`"evidence_class": "observed"` and goes into a separate investigation.
