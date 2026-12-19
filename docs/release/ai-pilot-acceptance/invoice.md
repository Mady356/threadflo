# Invoice evaluation

The [answer key](invoice-gold.json) defines 12 independently calculated scenarios before loading or calling the extractor. Each scenario yields two documents with separate invoice numbers. Run the generator from the repo root and direct its output to an empty fixture directory.

```sh
node --import tsx scripts/ai-pilot-acceptance/invoices.ts /tmp/threadflo-pilot-invoices
node --import tsx scripts/product-ops/digital-invoice-tests.ts
node --import tsx scripts/invoice-dispatch-tests.ts
```

| Inputs | Count | Result |
|---|---:|---|
| Digitally generated PDFs | 11 | All pages passed the native text classifier. The test verified every expected printed line on its source page, including continued tables. The structured provider receives marked native text on this path. |
| Image-only PDFs | 3 | Full original bytes preserved on the visual path, including the two-page scan. |
| Mixed PDF | 1 | Native first page and image second page retained as one original PDF. |
| Raster input documents | 9 | Three clean printed renderings, three simulated handwritten renderings, two degraded images, and one ordered two-page image set. Image generation and order verified. |

The 24 documents cover split and integrated GST, line and invoice discounts, freight, packing, explicit zero, multiple units and quantities, missing values, ambiguity, and a deliberately unreconciled printed amount. The handwriting renderings and degraded images are synthetic. Actual camera conditions and human handwriting remain to be represented by authorized examples. Representative native, scanned, and degraded renders were inspected locally. The [preparation manifest](invoice-preparation.json) lists generated filenames, SHA-256s and PDF preparation times.

## Verified locally

See the [local regressions](local-regressions.log) and [leased invoice fault results](leases-invoice.log).

- Missing key and rejected credential classified as configuration, HTTP 503 as provider failure, timeout as provider timeout, and a malformed completed result as failed validation. Faults were intercepted in process while using the real job and lease routines in PostgreSQL. The source-asset row survived unchanged, no review suggestion was created and there was no external request.
- Successful fixture extraction was stored at review. A failure after the extraction checkpoint reused it on retry without a second extraction call. Stale retakes and changed derivatives refused late publication. The invoice lane still claimed work while garment slots were occupied.
- The known printed-total mismatch triggers a hold. An unreadable charge/quantity/rate remains unknown and explicit zero survives. Normalization no longer turns a description into a supplier code on the compact path or drops a goods line as freight.
- The prior independent audit covered photograph/PDF upload, private storage, and byte-identical retrieval. This run checked PDF pass-through, durable job/source association and source retention under simulated faults. Hosted byte retrieval and manual completion during a real outage still require a signed-in staging walkthrough.
- Purchase commits use the existing explicit confirmation. Job publication and captured suggestions are review work. Record and compare stock, purchase and financial effects before upload, after suggestions, after leaving manually and after explicit confirmation during the staging walkthrough.

## Live acceptance ledger

| Measure | Current result | Trial method |
|---|---|---|
| Field-level extraction | Unmeasured | Compare raw and normalized values to the stored key before operator corrections. Score explicitly required fields as correct/assessable. Score false fills on unknown fields separately. Preserve denominators by format and field. |
| Line completeness | Unmeasured | Match each expected line once using code, description, page and row order. Report matched, missing and extra lines separately, then score quantities, units, rates, tax, discount and totals. |
| Monetary reconciliation | Local hold behavior passed | Preserve the printed amount. Check subtotal minus discount plus charges, GST and rounding with a 0.01 INR measurement tolerance. Record disagreement with the printed amount separately and verify the existing application hold. |
| Correction effort and operator time | Unmeasured | Use clean, multi-page/GST and poor or ambiguous documents. Randomize paired variants between manual and assisted entry, switch order across operators, and hide the key. Measure active time, waiting, edited fields, added or removed rows, and final accuracy. Stop before posting for this comparison. |
| End-to-end wait | Unmeasured | Record source finalized, enqueued, first claim, provider response, review available and operator-confirmed timestamps. Report by format and attempts. Local PDF preparation median was 261 ms for 11 text-native PDFs, with a 226–2,407 ms range, and 333 ms for four visual fallbacks, with a 265–359 ms range. The manifest records individual timings. |
| Tokens and cost | 0 provider requests, $0 actual spend | Capture request ID, exact model, input/output/cached tokens and billed cost from the dedicated project. Keep missing usage null, and account for billed failed attempts in the project ledger. |
| Timeout and retry rate | Injected failures passed | Record native provider and job timeouts separately, first-attempt and eventual completion, checkpoint reuse, queue wait, and total attempts per document. |

For a pilot decision, agree thresholds before opening gold or outputs. Require zero unauthorized writes, zero unknown-to-zero errors in material fields, and zero posting before explicit confirmation. Report small denominators and every failed document. Preserve all source/review controls while deciding whether assisted entry improves operator time and accurate completion.
