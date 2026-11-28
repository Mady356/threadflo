# 06 Research experiments E01–E10

Implementation: [`lib/research/experiments/tally-zoho.ts`](../../../../lib/research/experiments/tally-zoho.ts). The experiments are read-only over the shared research store, use one REPEATABLE READ snapshot, and run as the requesting researcher (RLS). Each input is pinned to observations from its last completed full scan, with dataset, run, observation and version IDs in the output. Newer partial evidence and later individual detail fetches do not silently replace that basis. Separate datasets are not an atomic provider snapshot.

Each result is one of:

- `evidence_supported`: the sources contain what the question needs;
- `discrepancy_found`: the analysis ran and found a difference;
- `insufficient_evidence`: the data needed is absent. **No result is adopted as operational stock, a matching rule or a balance.**

## Synthetic fixture results

Recorded in [`evidence/experiments.json`](evidence/experiments.json). **Live merchant experiments: none run.** These rows show what the analyses detect on designed fixtures. They say nothing about any real merchant.

| # | Question | Tally (fixture) | Zoho Books (fixture) |
|---|---|---|---|
| E01 | Reconstruct expected stock from opening and movements; compare with native closing | **discrepancy_found**: 7 items reconstructed from opening plus book vouchers (cancelled and optional excluded; transfers and job-work moves netted per godown). One item differs by −1: the fixture's unrecorded physical adjustment. | **insufficient_evidence**: no opening, adjustment or transfer data in Books (Zoho Inventory) |
| E02 | SKU, barcode, article-code and native-ID completeness and uniqueness | **evidence_supported**: GUID 7/7 unique; aliases 6/7 with duplicate `SYN-CD-004`; part numbers 5/7; no native barcode | **insufficient_evidence** for full article-code coverage: the pinned list scan has unique item IDs and duplicate `DUP-IND-04`, but omits custom fields. Later individual detail evidence is a different collection basis. |
| E03 | Remaining-stock purchase provenance versus valuation estimates | **evidence_supported**: Closing stock batches compared with purchase batch references. Unique candidates retain quantity, voucher, date, location and purchase rate. Ambiguous and unattributed batches remain explicit. `CLOSINGVALUE` stays separate as accounting valuation evidence | **insufficient_evidence**: no lot identity in Books |
| E04 | Stable customer references | **evidence_supported**: ledger GUID stable across renames; GSTIN and phone presence counts only | **evidence_supported**: contact_id; email, phone and GSTIN presence counts only |
| E05 | Invoices, allocations, credit notes, outstanding | **insufficient_evidence** overall: known supplier bills reconcile, but OS-1001 has voucher allocations summing to 0 and no native bill observation. Native absence remains null, not an observed zero. Recognition, collection, fees and settlements remain separate vouchers. | **insufficient_evidence**: pinned complete list scans omit nested payment/credit allocations. Later details cannot silently turn the scan into a complete reconciliation; no 420.00 write-off conclusion is made from this basis. |
| E06 | Expense classification and allocation granularity | **evidence_supported**: cost-centre level where used (Retail Shop / Online Store), otherwise business only; salaries only aggregated | **evidence_supported**: location, customer and reporting-tag granularity; no product or order level |
| E07 | Job-work relationships | **evidence_supported**: JW-ORD-01 links fabric issued to the karigar godown with the received output. Charges linked only by order-number text. Unlinked job-work expenses are not attributed. | **insufficient_evidence**: no job-work objects in Books |
| E08 | Shopify, Razorpay, logistics references | **evidence_supported**: Shopify 4, Razorpay payment 2, settlement 1, Delhivery 2, Shiprocket 1, AWB 3 (pattern candidates) | **evidence_supported**: Shopify 3, Razorpay payment 4, settlement 1, Delhivery 1, Shiprocket 1, AWB 2, marketplace 1 |
| E09 | Edits, cancellations, backdating, stable identities | **evidence_supported**: edits as versions; cancelled 1 (S-0005); optional 1 (S-0006); backdated 1 (PUR-003 dated 2025-04-05, entered after 2025-07-01); deletions not observable | **evidence_supported**: edits as versions; void 1; source `last_modified_time` kept separate from retrieval time |
| E10 | Reconcile extracted records with native reports | **discrepancy_found**: vouchers balance, but the history fixture deletes its salary voucher while retaining prior synthetic native closings. Reconstruction differs by −60000 for HDFC and +60000 for Salaries. This is deliberately stale synthetic input, not a claim about real Tally behavior. Native report comparison still needs an authorized export. | **insufficient_evidence**: no verified reports API; use exported reports |

## How to run against future authorized evidence

`tallyExperiments(db, actor, connectionId)` and `zohoExperiments(db, actor, connectionId)` take an authorized research connection. Preserve the emitted exact evidence pins and report file hashes. Missing/nonfinite balances, batch quantities and godown distributions remain unknown and produce insufficient evidence; observed zero remains zero. Missing job-work references stay separate, and reused order text cannot join different workers. No accounting FIFO inference establishes physical piece identity.
