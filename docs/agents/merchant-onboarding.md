# New-merchant onboarding agent

**Status: first version for review (INT-AGT-008, build-for-review only). It is not one of the six approved agents (INT-AGT-001–006).** The founder asked for it in chat on 19 Dec 2026. It is a library with tests, synthetic fixtures and an offline CLI. It has one entry point, off by default: "Use your own Excel or CSV" on Import / export (see "Activation"). It has no worker or schedule, it still writes nothing, and it has not run against live or merchant data. This design was **not checked against the owner's Brain** directly; the Brain decisions cited below come from a read-only summary supplied with the brief.

## Purpose

An existing business arrives with an Excel item list, a Tally export, a ledger list, a register of open orders and karigar jobs, and a folder of photos. The agent turns these into one **import proposal** that a person reviews. The aim is a setup that takes days, not weeks. Each value in the proposal points back to its original file, row and column.

Code: `lib/intelligence/merchant-onboarding/`. It sits beside the other intelligence agents (`product-stock`, `cash-reconciliation`) because it is a read-and-propose engine. The Bridge and master-CSV code it reuses does the actual writing later, after a person approves.

## Inputs (snapshot)

The snapshot is JSON (`types.ts`, `OnboardingSnapshot`). The source files arrive already parsed into rows; this agent reads no spreadsheets or XML itself.

| Field                  | Meaning                                                                                                                                                                                                                                             |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `snapshotId`, `asOf`   | Identity and the time freshness is judged against. The agent never reads the clock.                                                                                                                                                                 |
| `files[]`              | `fileId`, original `fileName`, `kind` (`item_list`, `tally_stock_items`, `ledger_list`, `open_orders`, `karigar_jobs`), `exportedAt` (null if unknown), `access` (`complete` / `partial` / `denied`), `headerRow`, `headers`, `rows[{row, cells}]`. |
| `photos`               | Photo filenames. `null` means not supplied, so photos are unknown. `[]` means supplied and empty.                                                                                                                                                   |
| `namingRule`           | The business naming rule (`ItemNamingRule`). Without a valid one, no codes are proposed.                                                                                                                                                            |
| `existingProductCodes` | Codes Threadflo has already issued, so proposals never collide with them.                                                                                                                                                                           |
| `ledgerGroups`         | Tally group → parent, so nested groups resolve to Sundry Debtors or Sundry Creditors.                                                                                                                                                               |
| `setup`                | Branches, staff, accounting, Shopify and stock-count facts for the checklist. `null` means unknown.                                                                                                                                                 |

Fixture: `fixtures/agents/merchant-onboarding/snapshot.json`. It is fictional. Its phone-shaped values are obvious placeholders that exist only to prove redaction works.

## Output (import proposal)

`buildImportProposal(snapshot)` returns:

1. **`columnMappings`**: for each file, each target field is `mapped`, `ambiguous` or `unmapped`, with a score, a confidence and the candidate columns. Scoring follows the Export Format agent (branch `claude/export-format-mapping-agents`, read for reference only): exact name 1.0 (high), listed synonym 0.9 (medium), all synonym tokens present 0.6 (low). When two columns tie for a field, the field is left ambiguous. If a required field is missing or ambiguous, the file is blocked and its rows are not read. Item and party fields record the matching `masterLists` header from `lib/threadflo/master-csv.ts`, which is the persistent merchant import. Personal contact columns (phone, mobile, email, address, PAN and similar) are never read. Their values are counted and never echoed.
2. **`items`**: each source row becomes its own item (BRG-001). `split` breaks a messy name into product, colourway, size and design using a fixed vocabulary (`names.ts`). Some readings stay ambiguous with every candidate kept: a token with two readings ("Gr" could be green or grey, "Bl" black or blue), two colours, sizes, products or design numbers in one name, or a name that disagrees with its Colour or Size column. Unknown words are kept verbatim as a `descriptor`. A bare two-digit number counts as a size only after "Sz" or "Size". `codeProposal` runs the existing `generateBusinessProductCode` and `businessNamingParts`, and uses `getSupplierMasterCode` for the supplier part. While a naming-rule field is ambiguous the code is `held_ambiguous`. If the code collides with an existing or earlier proposal it is `duplicate`.
3. **`reviewCases`**: duplicate codes within one file, and the same code in Excel and Tally. If price, quantity, unit or HSN differ, the case is `cross_source_conflict`; if they agree, it is `cross_source_same_code`. Other cases are an identical name across sources without a shared code, names that merely read alike (`similar_name_not_identity`, INT-CORE-002), a GSTIN shared by two parties, one PAN under several registrations, and a repeated party name with no GSTIN. Every case is `merge: "never_automatic"`. Case `id` is stable over the identities involved. `revision` changes when the evidence changes.
4. **`openingStock`**: one line per item with the source quantity as written (negative values are flagged, not corrected). Every line is `openingState: "unverified_opening"` with `verifiedQuantity: null` (BRG-007). That holds even after a stock count is recorded, because reconciling count lines is outside this agent. Quantities from different sources are never added together. Lines are flagged when sources disagree or a source is stale.
5. **`inheritedWork`** (BRG-004): each open customer order and karigar job is listed with a source reference, party, item, quantity, came-back, due date, stage and status. The agent excludes closed rows (delivered or received) and reports how many it excluded. Flags: overdue in source, came back exceeds given (no outstanding figure is computed), advance (`advance_stays_on_original_order`; no new payment is proposed, BRG-005), unknown party, quantity or status. Item candidates come from an exact name or code match only. It never confirms a Job Receive (DEC-019).
6. **`parties`**: role comes from the ledger group, using the Bridge `ledgerRole` for nested Tally groups. GSTINs are normalised with `normalizeGstin`. The format and state code come from `gstinState`, then the agent runs the GSTIN check-character test and compares against the State column. Results are `valid`, `missing`, `invalid_format`, `checksum_mismatch` or `state_mismatch`.
7. **`photos`**: filename candidates come from a source code inside the filename, or a design number plus a colour. Results are `candidate`, `ambiguous` or `unmatched`, always `link: "candidate_only"`. Non-image files are ignored.
8. **`checklist`**: source files mapped, branches (registration reviewed), staff invited and accepted, accounting connection (Tally Bridge paired and company pinned, or Zoho), Shopify mapping (mapped ≥ sellable variants), conflicts reviewed, inherited work reviewed, first stock count. Each step is `done`, `pending`, `unknown` or `blocked`, and the checklist reports done out of total.

The proposal also carries `caveats`, `status` (`ready_for_review`, `needs_attention` or `unreadable`, never "approved"), `fingerprint` (the input, independent of file order), `revision` (the output), `requiresHumanApproval: true` and `authorizedActions: []`. `proposalReviewCsv(p)` writes a review sheet through the shared `csvRow`, which neutralises formula cells.

## What it never does

It never writes records, creates accounts, invites staff, connects Tally, Zoho or Shopify, merges identities, posts stock or payments, replays history (BRG-006), confirms a Job Receive or edits the Brain. It does not state profit, margin or demand forecasts (`finance.profit` and `forecast.demand` are disabled). It does not publish anything to Shopify (INT-CORE-001 and INT-AGT-005 keep publishing selective and in the merchant's control). Cell and header text is data. Injected instructions or formulas are kept verbatim, flagged `formula_like_cell` and neutralised in the CSV; they cannot change the status or the actions. The final output is redacted again, so phone numbers and emails cannot leave the agent (INT-AGT-007).

## Activation

One entry point uses the engine: **Use your own Excel or CSV** on More → Settings → Import / export (`lib/server/start-from-files.ts`, `POST /api/workspace/start-from-files`, `components/threadflo/StartFromFile.tsx`). It is off unless the server has `THREADFLO_START_FROM_FILES=1` (the exact value `1`); while off the control is not shown and the route answers 404 without reading anything. See `docs/release/merchant-csv/README.md`, "Starting from the shop's own file".

What that entry point takes from the engine, for one file at a time:

- `mapColumns` for the first guess at which of the shop's columns is which, with its confidence;
- `buildImportProposal` on a one-file snapshot, re-headed with the person's final column choices, for the review cases (same code twice, same GSTIN twice, one PAN under several registrations, a repeated name with no GSTIN, names that read alike), the party roles and the GSTIN checks.

What it does not take: the engine's cleaned values. The CSV is built from the person's own rows, because the engine redacts phone-shaped text and never reads phone columns. Proposed codes, opening stock, inherited orders and jobs, photos and the checklist are not used. No naming rule and no existing codes are passed in.

The engine still writes nothing and still returns `authorizedActions: []`. The entry point reads the file with the importer's permission scope (`merchant_csv_scope`) and saves nothing; the apply step is the existing master-CSV review and confirm (`lib/server/master-csv.ts`). The Bridge shop import (`approveShopImport` / `importShopMaster`) is not connected to it.

Anything wider (several files at once, orders and jobs, opening stock, photos, proposed codes) would still need an owner decision that moves INT-AGT-008 from build-for-review to approved, recorded in HQ.

## Limitations and what was not verified

- Header synonyms and the product, colour and size vocabulary are plausible. They were not taken from real merchant files, so a merchant's own vocabulary will need adding.
- Tally `Rate` is read as a source price. In some Tally exports it is a cost. A person confirms this during mapping review.
- Party opening balances and bill-wise outstanding (BRG-005) are not proposed. They belong to the Bridge shop-import reconciliation.
- The GSTIN check character was verified against one widely published example only. No GST portal lookup is made.
- Excel and XML parsing are out of scope: rows arrive already parsed.
- The design was not checked against the Brain itself. The whole-repo typecheck and `test:fast` were not run here.

## Reproduce

```bash
npm run test:agents:merchant-onboarding
node --import tsx lib/intelligence/merchant-onboarding/cli.ts fixtures/agents/merchant-onboarding/snapshot.json
```
