# Synthetic Palitu sample rehearsal

Invented data. The column names, status words and date format are **synthetic aliases, not Palitu's or any courier's or bank's real export**. Names, phones and addresses are fake and exist only to show that the sample check ignores them.

- `courier-export-1.csv`: earlier export. SYN-PAY-02 is scheduled.
- `courier-export-2.csv`: later, overlapping export. SYN-PAY-01 repeats with the shipment's newer balance, SYN-PAY-02 is paid, SYN-PAY-03 repeats unchanged, SYN-PAY-04 is new.
- `bank-credit.csv`: one ₹300 credit for SYN-PAY-02's UTR, plus a debit row that is skipped.
- `courier-export-2-shared-utr.csv` + `bank-credit-shared-utr.csv`: SYN-PAY-02 and SYN-PAY-04 are paid by one ₹500 UTR (ambiguous identifier).
- `mapping.json`: importer field → column name for these files.

See `docs/CASH_V2_PALITU_SAMPLE.md` and `scripts/cash-sample-check.ts`.
