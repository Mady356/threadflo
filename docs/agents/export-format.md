# Export Format agent (first version, off)

Status: **design and synthetic tests only.** Nothing is wired into the app, no route or worker exists, and it has not run on a real merchant export. The design was **not checked against the owner's Brain decisions** (the Brain is not reachable from the environment this was built in).

## Purpose

A merchant uploads a CSV export (a bank statement, a courier COD remittance, or a courier COD allocation report). Its columns rarely match the Cash importer's formats. This agent proposes a column mapping, shows what it will ignore, and previews what the real importer parser would accept or refuse. **A person approves the mapping. The agent never imports.**

Code: `lib/agents/integrations/export-format/` (`engine.ts`, `targets.ts`, `cli.ts`). It sits under `lib/agents/` rather than `lib/intelligence/cash-reconciliation/` because it is a proposal layer over several modules (the importer, the sample-check script, the logistics report research). It is not part of the importer.

## What it reuses

| Existing work                                                                                              | How it is used                                                                                                                                                                                                                             |
| ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `lib/intelligence/cash-reconciliation/import-format.ts`                                                    | Targets are `csvHeaders` (bank, cod, cod_allocations). The preview runs `parseCashFile` row by row and then on all accepted preview rows together. The importer's own error text is reported. A test fails if the importer header changes. |
| `scripts/cash-sample-check.ts`                                                                             | `parseCsv` reads the upload. `courierFields` and `bankFields` give the required flags and reasons. The proposal includes `sampleCheckMapping`, which has the same shape as `--map mapping.json`.                                           |
| `scripts/research/fixtures/logistics/palitu-sample/`                                                       | A test proposes mappings for the rehearsal headers. The result equals the committed `mapping.json`: courier fields, status words, date format and bank fields. Feeding it to `analyzeSample` gives no parse errors.                        |
| `docs/CASH_V2_PALITU_SAMPLE.md`                                                                            | Fields to keep and fields to remove. Free-text narration is ignored, and a UTR inside it is not extracted.                                                                                                                                 |
| `lib/research/adapters/logistics-reports.ts`, `docs/integrations/research/shiprocket-delhivery/reports.md` | These record that native Shiprocket and Delhivery headers are unverified. The synonyms here are therefore labelled as plausible aliases, not provider formats, and every mapping needs approval.                                           |

## Input (snapshot)

```json
{
  "sourceId": "courier:shiprocket-style:synthetic",
  "kind": "bank_statement | courier_cod_remittance | courier_cod_allocation_report",
  "csv": "header row plus a few already-redacted rows",
  "previewRows": 5,
  "accounts": { "bank": "…", "provider": "…" },
  "approvedMapping": {
    "sourceId": "…",
    "kind": "…",
    "headers": ["…in order…"],
    "fields": { "<importer field>": "<source header>" },
    "approvedBy": "…",
    "approvedAt": "…"
  }
}
```

`accounts` are the values the person enters at import. They fill `bank_account` and `provider_account`/`courier_account`, which never come from a file column. Without them the preview uses placeholders and adds a caveat.

## Output

- `fields[]`: one entry per importer column. Each has a `status` of `mapped`, `ambiguous`, `unmapped` or `supplied_at_import`, plus the source column, a numeric `confidence` with a band, a `reason`, and the candidates it considered.
- `missingRequired[]`: required importer fields with no candidate, or with an ambiguous one.
- `ignoredColumns[]`: every unused column with a reason: `personal_header`, `personal_value_shape`, `free_text`, `candidate_for_ambiguous_field`, `weaker_candidate` or `not_needed`. Values are only counted (`nonEmptyValues`, `personalLookingValues`).
- `transforms`: the detected date order (`DMY`, `MDY`, `DMY_assumed` or `conflicting`) and the status words translated to the importer's Completed/Pending. Unknown status words are only counted.
- `preview`: for each sample row, `accepted`, `rejected` (with the importer's message) or `skipped` (a debit row in a bank statement), plus transform issues and the parsed importer row. `wholePreview` parses the accepted rows as one file.
- `drift`: added, removed, renamed (at the same position) and reordered headers compared with the approved mapping, and the fields affected.
- `status`: `ready_for_review`, `blocked_missing_required`, `approved_mapping_applies`, `drift_requires_reapproval` or `unreadable`.
- `fingerprint`: source, kind and headers. `revision`: the whole proposal. Re-running on the same input gives identical output.
- `requiresHumanApproval: true`, `authorizedActions: []`.

## Matching rules (deterministic)

1. Headers are normalised: lower case, punctuation removed, `₹`/`INR`/`Rs` dropped, and abbreviations expanded (`Txn`→transaction, `Ref`→reference, `No./Number`→no, `Cr`/`Dr`, `Amt`, `Chq`).
2. Scores: the exact importer column name is 1.0; a listed synonym is 0.9. If every word of a multi-word synonym is present, with at most two extra words, the score is 0.6. A score drops by 0.3 if sample values do not look like INR amounts or dates. Anything below 0.5 is not a candidate.
3. A column competes only for the fields where it scores highest. A field is mapped only when exactly one column holds its top score and that column is not also the top pick for another field. **Two candidates for one field stay ambiguous and are not picked.** For example, a statement with both `Txn Date` and `Value Date` leaves `booked_at` ambiguous.
4. Synonyms include Indian bank columns (Narration, Txn Date, Value Date/Value Dt, Cr Amount, Deposit Amt, UTR/UTR No, Cheque/Ref No, Txn Ref No) and Shiprocket- and Delhivery-style courier columns (CRF ID, AWB Code, Waybill No, Remittance No, Bank Reference, Amount Collected, COD Charges, Processed Date, Payout Date, Balance With Courier).
5. Amounts: `1,23,456.50`, `12,34,567`, `123,456.00`, `₹ 980.00 Cr` and `INR 500` are normalised. Negative, `Dr` and malformed groupings are passed on, flagged, and left for the importer to refuse. Dates: ISO, `DD-MM-YYYY`, `DD/MM/YYYY` and `05-Nov-2026` are read, with time parts ignored. Two-digit years are not read. Day-first is assumed only when no sample value proves the order, and a caveat says so.

## Personal data

A column is personal by header when it names a person (customer, consignee, buyer or recipient name, or a header that is only "Name"), or when it names a phone, email, address, pincode, PAN, Aadhaar, IFSC, UPI/VPA or account number. It is personal by value when any sample cell looks like an email, a `+91`/separated phone, a PAN or a spaced Aadhaar. A column of plain 10-digit mobiles is also personal when its header matches no field. (`lib/research/sensitive.ts` was not reused: its name rule treats "Shipping Charges" as personal, and its phone rule flags 12-digit AWBs.) Free-text columns such as Narration are ignored. Personal columns never take part in matching. A header cell that looks like a personal value (a headerless file) is replaced by `[column N]`. A mapped value that looks personal is withheld from the preview.

## What it never does

It does not import, store or approve a mapping, or call the database or the network. It does not extract a UTR from a narration. It does not reuse an approved mapping when the headers have changed in any way. It does not pick between equal candidates. It does not echo personal values. CSV and header text is data: an instruction written in a cell or header changes nothing (tested). Formula-like identifiers (`=…`, `+…`, `@…`) are flagged in the preview.

## Activation

Off. No route, worker, UI or env flag exists. Before any use on real files, the owner would need to approve three things: (1) storing approved mappings per source, which is a new record and needs approval as a business-information change under AGENTS.md; (2) the upload surface and who can approve a mapping; (3) a real authorized export checked through `scripts/cash-sample-check.ts` (issue #94). An entry point would sit behind an env flag that must equal `1`.

## Limitations, not verified

- No real Palitu, Shiprocket, Delhivery or bank export has been seen. Every synonym is an unverified alias.
- The `cod` (COD remittance) kind has no counterpart in `cash-sample-check.ts`, so `sampleCheckMapping` is null for it.
- A single `Amount` column paired with a `Cr/Dr` indicator column is not handled. `credit_inr` stays unmapped.
- The UTR inside a narration is not extracted.
- Personal-name detection by value is not attempted. Names are caught by header only.
- Only the first 50 rows are examined, and at most 20 are previewed.

## Reproduce

```sh
npm run test:agents:export-format
node --import tsx lib/agents/integrations/export-format/cli.ts fixtures/agents/export-format/indian-bank-statement.json
```

Fixtures (synthetic) are in `fixtures/agents/export-format/`.
