# Merchant CSV import and product export

The workflow lives under **More → Settings → Import / export**. The existing settings page and its address remain available. Owners and admins can download templates, review a file, confirm the rows and retrieve its saved result. The API and database both check the signed-in business, role and selected branch. Supplier and customer creation also uses the contact and Sales scope checks.

## Import contract

| List | Columns | Creation authority |
| --- | --- | --- |
| Items | Name, Code, Category, Fabric, Colour, Size, HSN, Unit, Price, Parent code, Supplier name, Supplier GSTIN, Supplier article code | Item Master catalogue command and products |
| Suppliers | Name, Phone, City, GSTIN, State, Notes | More contact command and external parties |
| Customers | Name, Phone, City, GSTIN, State, Type, Notes | Customer Master command and Sales customers |

Name is required. Files may contain up to 500 nonblank data rows and 2,000,000 bytes. The parser accepts UTF-8 with an optional BOM, quoted fields, commas, doubled quotes and multiline values. Unknown headers and malformed quoting fail review. Cell-count mismatches and invalid fields are row corrections. Original field strings and physical CSV line numbers are retained with the import.

Item prices are INR catalogue defaults, inclusive of GST, with up to two decimals. The parser accepts standard and Indian digit grouping and an optional INR marker. Code and HSN remain text. For example, `00042` and `052010` retain their zeros. A supplied HSN remains a catalogue reference. The item tax review still establishes the classification used to issue invoices. The defaults for missing item category and unit are Uncategorised and pcs. A blank code uses the existing pending-code workflow. A variant can reference the business code or retained alias of a previously saved active design in the selected branch. It needs colour or size. Named designs are distinct from their variants and physical pieces. To receive a design using a supplier article, first create or import the supplier. Enter its saved name or GSTIN and the article code on the design row. Threadflo checks the saved supplier and article against the same product identities that Purchase uses. Variants inherit their design context and do not assign a second supplier article.

Supplier phones retain their entered formatting and use the shared normalization for identity checks. Customer mobiles use the existing Sales format. GSTIN and state use the existing contact validation. City maps to the supplier location or customer address. Customer type defaults to Retail. The existing contact and customer tables remain independent because historical external-party IDs and canonical Sales customer IDs represent different workflows.

The review shows rows ready for creation, identical existing records and conflicts. Conflicts sharing an identity in the submitted file require correction. During confirmation, PostgreSQL rechecks each row against current Masters. An unchanged existing record is reported separately. An identity conflict leaves the affected master untouched. Import creates catalogue and directory records without stock, pieces, opening balances, barcodes or transaction postings.

### Import requests

- `POST /api/workspace/master-imports?entity=<branch>&kind=<kind>&id=<uuid>&action=review&file=<filename>` accepts raw CSV bytes and returns the durable review. The input hash binds the operation ID to that file. Kinds are `items`, `supplier` and `customer`.
- `POST /api/workspace/master-imports?entity=…&kind=…&id=…&action=confirm` records up to 20 rows. Canonical writes and their row receipts share the transaction. Existing command locks protect interactive writers as well as competing imports. A retry reuses the recorded import and row operation identities.
- `GET /api/workspace/master-imports?entity=…&kind=…&id=…` reads the original result. The response includes the file, whether confirmation has started, and rows with physical line, display name, state, reason and canonical master ID when available. A pending row remains unconfirmed.
- The same GET with `download=corrections` downloads confirmed correction rows as UTF-8 CSV. It includes the input columns, original record-start line, reason and any extra cells. Spreadsheet formula-like text is escaped. Correction files can be edited and reviewed under a new import identity.

The browser retains the latest import ID in this browser for the signed-in actor and branch. After a lost confirmation response, **Check import** reads that ID. If rows remain pending, **Resume import** picks up the same job. Recovery can also use the original ID through the authenticated GET after a browser change.

## Starting from the shop's own file

Real shops keep their items, suppliers and customers in their own Excel sheets and Tally exports, with their own column names. With the switch on, **Import / export** shows **Use your own Excel or CSV** above the template upload. It opens a step of its own, **Your own file**. An owner or admin (or the Threadflo team signed in as an admin of the shop) picks one `.xlsx` or `.csv` file, says whether it holds items, suppliers or customers, checks which of the file's columns goes into each template column, and presses **Review import**. From there it is the import described above: the same review, the same confirm, the same row results. **Back to your file** from an unconfirmed review returns with the file and every choice as they were.

**The switch.** `THREADFLO_START_FROM_FILES` is read on the server only. Only the exact value `1` turns it on. Off (the default) means the control is not shown and `POST /api/workspace/start-from-files` answers 404 before it signs anyone in or reads a byte. The template import does not depend on the switch. The browser learns the state from `/api/workspace/bootstrap` (`flags.startFromFiles`).

**What it does.** `POST /api/workspace/start-from-files?entity=<branch>&kind=<kind>&choices=<json>` takes the file's bytes (up to 2,000,000) and returns what Threadflo understood and the import CSV made from it. `choices` carries only positions, row numbers and case IDs: the sheet, the header row, a template column → source column map (or `null` for "leave empty"), the row numbers ticked in, and the IDs of long "Needs a look" lists ticked in whole.

- The file is parsed in memory for that one request (`lib/research/files/tabular.ts`; formulas are never evaluated, macros never run). It is not stored, and no file name, column name or cell is logged. The browser keeps a copy of the chosen file's bytes in the tab and sends it again for each change of choice. **Review import** is available only while the answer on screen belongs to the choices on screen; after a lost connection the step offers **Try again**.
- The header row is looked for in the first 15 rows, so title rows above it are fine. The person can pick another row, and another sheet when the workbook has several. A second line of names under a merged title (Tally's "Closing Balance" over "Quantity, Rate, Value") is read as part of the header.
- A design number is used as the code when the file has no code column and most rows have a design number of their own. When several rows share one, the code is left empty and the screen says why. The person can choose either way.
- "Rate" in a Tally stock export is what the stock cost, so it is never taken as the price by itself. In a plain item list it is taken, with a warning beside it.
- The column guesses and the "Needs a look" cases come from the merchant-onboarding engine (`lib/intelligence/merchant-onboarding/`, see `docs/agents/merchant-onboarding.md`). The person's choices override the guesses. A file with no column chosen for Name cannot be converted.
- Every value in the CSV comes from the person's own rows, not from the engine's cleaned copies, so a 10-digit code or a phone number arrives as written. Four things are tidied so the importer accepts them: a price such as `Rs. 1,450/-`, a state name (turned into its GST state code), an HSN written with dots or spaces, and a customer Type that is not Retail or Wholesale (left empty).
- The CSV uses the template columns plus the three correction-report columns (`Original row`, `Correction reason`, `Extra cells`). `Original row` holds the row number in the person's file, and the review is asked for with `rows=original`, so the review, the results and the corrections file all use that row number. The import is saved under the person's own file name. With those columns present the importer removes the spreadsheet guard that `writeCsv` puts on cells starting with `=`, `+`, `-` or `@`, so `+91 …` reaches the review as written.
- Files longer than 500 rows are split into parts of up to 500 rows (and never more than 2,000,000 bytes). The screen reviews them one after another: "Part 1 of 3". A source file may hold up to 5,000 rows.
- Before the review the screen also shows which rows the importer's own check (`prepareMasterCsv`) will ask to be corrected. They are not counted as ready. When no row would be accepted there is nothing to review, and the reasons are listed.

**Limits.**

- **One writer.** The route never writes. Its only database call is the importer's own access check (`importAccess` in `lib/server/master-csv.ts`, which runs `merchant_csv_scope` through the read-only `merchant_csv_read`). Records are created only by the existing review and confirm, with their permission checks, operation IDs and row receipts.
- **Nothing is merged.** Rows that share a code, a GSTIN, a PAN, or a name without a GSTIN, and item names that read alike, are listed under "Needs a look" with their row numbers and what they hold, and are left out of the CSV unless the person ticks them in: row by row in a short list, all at once in a long one. In a ledger list, rows whose group says they belong to the other list (customers when importing suppliers, and the reverse) or to neither are treated the same way.
- **No opening stock.** A quantity column is named under "Not imported" and is never sent anywhere. Stock is counted separately.
- **No orders, jobs, payments, history, employees, job workers or photos.**
- **Variants only when the file says so.** `Parent code` is filled only from a column that names it. The importer checks a whole part against what is already saved, so designs go in parts of their own and their colours and sizes follow in the next part. Otherwise every row goes in as a stand-alone item with its colour and size.
- **Supplier links need both halves.** An item row keeps its supplier only when it has the supplier (name or GSTIN) and the supplier's article code, and no parent code. Otherwise the supplier is left off that row and the screen says how many. Import suppliers before items that name one.
- **File types.** `.xlsx` and comma-separated `.csv` (UTF-8, or the Windows code page Excel uses). The old `.xls` format, tab- or semicolon-separated text, PDFs and pictures are refused in plain words.
- **Codes already in Threadflo** are not read by this step. The review step checks every row against the saved lists, as it does for any CSV.

Checked on 25 December 2026 in Chromium at phone and desktop width, signed in as an owner, on a throwaway PostgreSQL with every migration and a local stand-in for Supabase's sign-in and data addresses: made-up Excel, Tally-style and CSV files taken through review and confirm to saved items, suppliers and customers, including a file of 1,240 items, a design with its colours and sizes, a lost connection and a lost confirmation. No stock was created.

Not yet done: a run on a real shop's Excel or Tally file, and a signed-in run on a hosted preview. All files so far are made up (`npm run test:start-from-files`).

## Export contract

`GET /api/workspace/product-export?entity=<authorised branch>` downloads the signed-in business catalogue across its authorised branches and includes unassigned catalogue records in that business. Explicit per-branch visibility restrictions apply, and archived products are excluded. The requesting branch establishes access. Each record includes its product ID, design ID, design or variant label, branch, business and retained codes, supplier article code, catalogue barcode, category, common attributes, HSN reference, unit, available default prices and linked legacy master ID where present. The retained aliases column contains a JSON array. Blank price fields represent unavailable defaults.

The export covers catalogue records and price defaults. Stock, pieces, valuations and transactions are outside that file. Pagination uses immutable product IDs and requests 250 records per page until exhausted. Each page is read at request time. The route verifies all pages before returning the download. The CSV uses a UTF-8 BOM, CRLF, compatible quoting and formula protection. To retain leading zeros in spreadsheet applications that infer types, import Code and HSN as text columns.

The previous client-store transaction JSON and business snapshot downloads display **Unavailable**. They were incomplete and provided no restore capability.

## Release handoff

Apply the three forward migrations in order on the release agent's isolated target copy:

1. `20261206235247_merchant_master_csv.sql` adds the tenant- and actor-scoped import ledger, row confirmation commands and export paging. It depends on the Item Master catalogue, colour aliases, More contact audit, shared customer master and Purchase supplier registration commands in the pilot chain.
2. `20261207000504_merchant_branch_registration_review.sql` extends the existing Business details transaction and receipt. The owner or admin can record the branch registration type after reviewing the saved GSTIN and billing address. Existing IRP and turnover data are preserved on a re-review of the same GSTIN and registration type. Initial turnover remains unknown and existing e-invoice review gates still apply.
3. `20261207002036_merchant_staff_invitation_acceptance.sql` makes a verified staff acceptance, membership receipt and initial branch grant atomic. The invitation page uses an invitation-specific OTP request. Operational staff get access to the initial branch after accepting, subject to existing permissions. Authorized staff can sign in using their accepted link and verified phone while their membership is active. Owners still verify through email when creating an organization.

Rebuild the target-specific release manifest from the approved target snapshot before promotion. The historical manifest is unchanged. The fresh operational replay now includes forward migrations appended to its reviewed chain. The application change and all three migrations should be promoted together after release approval. This task uses isolated data only.

## Evidence

The [baseline browser run](evidence/baseline.json) used the reviewed pilot SHA `621489132bd0aa7e1841e19a71ccb6779d9ecf2c`. The item and supplier screens reported success with zero matching PostgreSQL records. The item appeared in the importing tab and disappeared from the fresh session. Sales could retrieve a canonical product omitted from the old product CSV.

The [authenticated browser results](evidence/acceptance.json) cover a newly registered synthetic merchant on isolated Supabase. Imported records survived reload and a fresh authenticated browser session. Masters, Purchase and Sales could retrieve them. The test also covered a dropped confirmation response, concurrent and repeated requests, a spreadsheet-safe correction file, tenant and staff access, and unchanged stock and balances during import. An export of 1,009 product rows matched the product IDs in PostgreSQL exactly. The additional catalogue rows were generated through authenticated imports.

The merchant completed email verification and password reset through Mailpit, then configured a branch and godown. The merchant invited a Sales staff member, who accepted with a local test OTP and switched between two businesses. The same merchant journey posted a Purchase and receipt, issued and paid a Sale, processed a return, completed a Production issue and receipt, and signed out. The browser reported zero page errors.

TypeScript, the production build, workspace and onboarding regressions, Sales posting and Production receipt regressions passed. Lint reported zero errors and 181 warnings. A fresh Supabase PostgreSQL 17.6 rehearsal applied all 212 migrations and checked the gated schemas and operational RPC contracts. A native PostgreSQL rollback regression also checked variant and parent identities, retained aliases, leading-zero codes, attributes, price, unit, stock isolation and direct database grants.

The browser screenshots use Threadflo's task headers, notice and button tokens, and compact navigation rows. The local app shows its Local preview marker. The partial result adds a row outcomes disclosure for reviewing individual records. The screenshots are available for founder review.

| State | Browser screenshot | Figma frame |
| --- | --- | --- |
| Complete | [390 × 844](evidence/complete.png) | [3040:39809](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7?node-id=3040-39809) |
| Partial | [390 × 844](evidence/partial.png) | [3040:39833](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7?node-id=3040-39833) |
| Interrupted | [390 × 844](evidence/interrupted.png) | [3040:39882](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7?node-id=3040-39882) |

Run the browser acceptance script against a disposable local Supabase instance with GoTrue, PostgREST and Mailpit. Set the site URL to `http://127.0.0.1:3271`, allow its auth callback paths, require email confirmation and apply the full migration tree. Hosted email, SMS delivery and IRP registration require separate acceptance. Local staff acceptance uses the reserved NANP test number `12025550104` in the Supabase `auth.sms.test_otp` map and the matching value in `LOCAL_STAFF_TEST_OTP`. The disposable stack uses placeholder SMS provider configuration for the fixed test number. Set `LOCAL_STAFF_TEST_PHONE` to another mapped, reserved 202-555-0100 through 0109 number when repeating the test. [Supabase local auth testing](https://supabase.com/docs/guides/auth/testing-auth-flows)

```sh
node scripts/integration/real-auth-server.mjs 3271 <local-status.json>
node --import tsx scripts/integration/merchant-csv-acceptance.cjs <local-status.json> <evidence-directory>
```
