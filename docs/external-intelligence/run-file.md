# External Intelligence run file (v1)

A researcher hands over one experiment run as one JSON file. The founder imports
it on the investigation screen (or `POST /api/internal/intelligence/external/{id}/runs`).
Nothing is searched again; no provider is called.

```jsonc
{
  "schema": "threadflo.external-intelligence.run/v1",
  "evidence_class": "observed",            // or "synthetic_demo"; never mixed in one investigation
  "run": {
    "id": "palitu-2026-12-12-a",           // stable id; re-importing the same id + content is a no-op
    "collected_at": "2026-12-12",
    "method": "Monid free search (PR #93 client)",
    "researcher": "name or role",          // optional
    "notes": "optional"
  },
  "catalogue_baseline": [                  // what the merchant already tells shoppers
    { "product": "Classic cap", "url": "https://…", "checked_at": "2026-12-12", "verified": true,
      "answers": { "fit": "not_stated", "material": "answered" },   // answered | partial | not_stated | unknown
      "note": "optional" }
  ],
  "retrievals": [                          // one per source × query, including failures
    { "source": "youtube", "query": "cap fit", "status": "ok",     // ok | empty | failed | not_run
      "hits_returned": 10, "hits_reviewed": 5, "comments_available": 40, "comments_reviewed": 10,
      "calls": 2, "minutes": 12, "missing_fields": ["published_at"], "note": "optional" }
  ],
  "evidence": [
    { "id": "yt-3-c2",                     // unique within the file
      "source": "youtube", "query": "cap fit", "rank": 3,
      "url": "https://…",                  // public link the founder can open
      "original_url": null,                // set when this item reposts/quotes another
      "author": "handle",
      "collected_at": "2026-12-12",        // defaults to run.collected_at
      "published_at": null,                // null when unknown
      "evidence_type": "buyer_question",   // buyer_question | buyer_observation | creator_claim | seller_promotion | other
      "theme": "fit",
      "stance": "supports",                // supports | contradicts | neutral
      "relevance": "relevant",             // relevant | false_positive | off_topic
      "relevance_note": null,              // e.g. "Cleveland Indians cap, not India"
      "paraphrase": "Short paraphrase (≤500 chars).",
      "excerpt": "Minimal verbatim excerpt (≤280 chars), optional.",
      "geography": "Only explicit context, e.g. 'mentions ordering from Indian sites'"
    }
  ]
}
```

Rules applied on import: every problem is listed at once; links must be public
http(s) with no credentials; reviewed counts cannot exceed returned counts; a
failed retrieval cannot report hits; at most 500 evidence items per run and 2 MB
per file. Reusing a run id for different content is refused: give the new run
its own id. Keep credentials, private customer data and bulk raw comment dumps
out of the file.
