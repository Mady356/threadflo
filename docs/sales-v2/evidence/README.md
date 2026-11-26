# Native / application comparisons

These images are committed for review, not a statement that every screen passes.
Each pair shows the **approved Figma frame on the left** and the **operational
React route on the right**, unscaled. Records are fictional local test records.
The Figma32px status bar is preview-only; task content excludes it, while
bottom-anchored sheets and footers remain viewport anchored. Actual references,
dates and payment provenance must not be replaced with decorative sample data.

Use [the state matrix](../state-matrix.md) for exact nodes, recorded routes,
visual and functional results, evidence boundaries and remaining differences.
[artifact-index.json](artifact-index.json) records each committed pair's hash
and its original application/native hashes. A screenshot is not transaction
proof; actual API/native PostgreSQL results are listed separately in
[test-results.md](../test-results.md).

The packaging script copies only existing hash-matched QA pairs. It does not
create screenshots, invent absent URLs, crop failures out, or promote results.
I27 remains source-only. The newly approved ADV01–29 now have final operational
captures and independently reviewed comparisons. I32's old ledger pair remains
explicitly historical/superseded, not an additional current workflow. Missing
evidence elsewhere is never promoted by the completed ADV packet.

## Portable result packets

These are exact mechanical copies of the reviewed fictional local packets,
not new test runs or evidence inferred from screenshots:

- [ADV browser states](reports/advance-browser-results.json) and
  [independent29-frame visual review](reports/advance-independent-visual-review.json).
- [Native/PGlite transaction and concurrency assertions](reports/advance-backend-results.json).
- [Final actual browser/API/native PG result](reports/advance-real-browser-results.json).
- [Fresh canonical connected-native schema result](reports/connected-native-results.json).
- [Separate later-additional-receipt entry gap](reports/advance-additional-receipt-entry-gap.json).

Internal QA paths are retained as provenance, not portable image links; the
comparison index provides the committed screenshot files. None of these packets
certifies hosted Auth/JWT/RLS configuration, merchant acceptance or deployment.
