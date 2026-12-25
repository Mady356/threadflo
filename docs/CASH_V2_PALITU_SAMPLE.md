# Cash V2: Palitu sample request and check

Status: **real-export compatibility pending** ([issue #94](https://github.com/Mady356/threadflo/issues/94)). Everything in this repository is synthetic. Do not commit, paste or attach the real files or the revealed report anywhere.

Build-for-review additions (INT-AGT-008), the COD cash calendar and payment-claim matching, reuse these import shapes and are described in [Order and cash capabilities](agents/order-cash-capabilities.md).

## What we are asking Palitu for

Three files, from the same courier account and the same bank account:

1. **Courier COD remittance export, earlier.** Taken while at least one installment of a COD order was still pending or scheduled.
2. **Courier COD remittance export, later.** The same report type, run again after that installment was marked paid. It is fine, and useful, if it repeats rows from the first export.
3. **One bank statement credit.** The credit row for the installment that became paid. Other rows can be deleted, or left in if they are debits.

Please export the files exactly as the courier and bank produce them (CSV preferred) and redact by **deleting columns or replacing values consistently**, never by re-typing amounts or dates.

## Fields to keep and fields to remove

Keep these unchanged. If an identifier must be masked, replace it with the **same token everywhere it appears in all three files** (for example `PAY-A` in both exports), so we can still see whether it survives between exports.

| Source | Keep | Why Cash needs it |
| --- | --- | --- |
| Courier | Allocation / payout / installment ID | Joins the same installment across the two exports |
| Courier | AWB / waybill number | Counts the shipment's collection once across installments |
| Courier | Remittance / payout batch ID | Groups installments into one bank payout |
| Courier | Status (pending, scheduled, paid, …) | Detects the pending-to-paid change |
| Courier | Payout or processed date | Orders completions so the latest balance wins |
| Courier | COD amount, collected amount | Original collection |
| Courier | Deductions / fees | Separates fees from the payout |
| Courier | Payout / remittance amount | Expected bank credit |
| Courier | Balance or amount still with courier | Money not yet paid out |
| Courier | Bank reference / UTR | The only link from a payout to the bank credit |
| Bank | Transaction reference | Recognises a repeated statement |
| Bank | UTR or reference in the narration | Must match the courier's UTR (mask consistently) |
| Bank | Value date, credit amount | Bank evidence |

Remove freely: customer name, phone, email, address, pincode, order item details, the merchant's own order ID (unless it is the only shipment key), bank account number, IFSC, running balance, the free-text part of the narration, debit rows, and any unrelated credit rows.

If the courier has no allocation or installment ID, or pays several remittances in one bank transfer, please tell us. Both change how Cash can match.

## Questions to answer with the sample

- Does the allocation ID stay the same between the two exports?
- Is "balance with courier" per shipment or per installment, and as of export time or payout date?
- Does one UTR ever cover more than one remittance?
- Are amounts gross or net of deductions, and are blanks "zero" or "unknown"?

## Run the check when authorized files arrive

Use a disposable loopback database (the setup in [PR #91](https://github.com/Mady356/threadflo/pull/91)), on this branch, with the files kept outside the repository. First write a column mapping for the real headers by copying `scripts/research/fixtures/logistics/palitu-sample/mapping.json` (importer field → Palitu column, status words, date format).

```sh
export THREADFLO_INTELLIGENCE_TEST_DATABASE_URL='<disposable loopback URL>'
export THREADFLO_ORDER_OPERATIONS_FIXTURES=1 THREADFLO_CASH_RECONCILIATION_FIXTURES=1
node --import tsx scripts/cash-sample-check.ts \
  --courier ~/palitu-sample/courier-earlier.csv \
  --courier ~/palitu-sample/courier-later.csv \
  --bank ~/palitu-sample/bank-credit.csv \
  --map ~/palitu-sample/mapping.json \
  --import --out ~/palitu-sample/report
```

Without `--import` it runs offline only (no database). Identifiers in the report are hashed unless `--reveal` is passed. The exit code is non-zero if the importer's parser or the real importer rejects a file.

The report shows, in order: which required columns are missing and which columns were ignored, how each installment changed between the exports, a hand calculation of each payout against the bank credit and of each shipment's collection and balance, findings (repeated file, shared bank reference, reused allocation ID, conflicting repeat, unmatched credit), and then the real importer's result for both exports, the bank credit and a replay of all three.

Record the checked format, mapping, coverage and open questions on issue #94 using the hashed report only.

## Synthetic rehearsal

```sh
F=scripts/research/fixtures/logistics/palitu-sample
node --import tsx scripts/cash-sample-check.ts --courier $F/courier-export-1.csv --courier $F/courier-export-2.csv \
  --bank $F/bank-credit.csv --map $F/mapping.json --import --reveal
```

| Remittance | Expected | Verified | Courier balance | Cash status |
| --- | ---: | ---: | ---: | --- |
| SYN-REM-01, paid in both exports | ₹980 | not in sample | ₹200 | Awaiting bank evidence |
| SYN-REM-02, pending → paid | ₹300 | ₹300 | ₹200 | Matched |
| SYN-REM-03, paid in both exports | ₹785 | not in sample | ₹0 | Awaiting bank evidence |
| SYN-REM-04, new and scheduled | unknown | unknown | ₹200 | Awaiting courier payout |

Shipment `900000000101` collects ₹1,500 once across three installments. Replaying all three files adds nothing. With `courier-export-2-shared-utr.csv` and `bank-credit-shared-utr.csv`, one ₹500 UTR pays two remittances and Cash holds both for reference review instead of attributing it.
